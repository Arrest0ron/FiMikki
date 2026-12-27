import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export function prepareFloor(map, requested) {
  if (!map.spawn && map.eventTiles) throw Error('No open floor after event collision');
  if (!map.spawn) {
    for (const row of map.collision) row.fill(0);
    map.spawn = [Math.floor(map.width/2),Math.floor(map.height/2)];
    map.openFloor = true;
  }
  const [x,y] = requested ?? map.spawn;
  if (map.collision[y]?.[x] !== 0) throw Error('Spawn must be on open floor within the map');
  map.spawn = [x,y];
  return map;
}

export function asset(root, folder, name) {
  if (!name || /[\\/:]/.test(name)) return;
  return ['png','bmp','xyz'].map(ext=>join(root,folder,name+'.'+ext)).find(p=>existsSync(p));
}

export async function renderMap(root, file, map, path, timeout) {
  const {width,height,chipset,panorama} = map;
  const background = asset(root,'Panorama',panorama);
  const tiles = asset(root,'ChipSet',chipset);
  if (!tiles && !background) {
    throw Error((chipset ? 'Missing chipset '+chipset : 'No chipset assigned')+
      (panorama ? ' and missing panorama '+panorama : ' and no panorama'));
  }
  if (!tiles) {
    if (!background.toLowerCase().endsWith('.png')) throw Error('Panorama-only rendering requires PNG art');
    await sharp(background).resize(width*16,height*16,{fit:'fill',kernel:'nearest'}).png().toFile(path);
    return 'Panorama only';
  }
  const exe = join(root,'lmu2png.exe');
  if (!existsSync(exe)) throw Error('Missing lmu2png.exe in the source folder');
  try {
    execFileSync(exe,['--encoding','932','--no-events','--output',path,file],
      {cwd:root,windowsHide:true,timeout,stdio:['ignore','pipe','pipe']});
  } catch (e) {
    if (e.code==='ETIMEDOUT') throw Error('Converter timed out after '+timeout/1000+' seconds');
    const reason = String(e.stderr || '').trim() || String(e.stdout || '').trim();
    throw Error(reason.slice(0,200) || 'Converter failed with exit code '+(e.status ?? e.code));
  }
  if (!existsSync(path)) throw Error('Converter did not create an image');
  const meta = await sharp(path).metadata();
  if (meta.width!==width*16 || meta.height!==height*16) throw Error('Rendered image dimensions do not match the map');
  return panorama && !background ? 'Missing panorama '+panorama : '';
}

// One level of lossless Deep Zoom tiles. Only the overview needs to fit a GPU texture.
export async function publishMap(path, output, id) {
  const {width,height} = await sharp(path).metadata();
  const chunkSize = 1024;
  const large = Math.max(width,height)>2048;
  const overview = sharp(path);
  if (large) overview.resize(chunkSize,chunkSize,{fit:'inside',kernel:'nearest'});
  const data = await overview.png().toBuffer();
  const digest = createHash('sha256').update(large ? readFileSync(path) : data).digest('hex').slice(0,16);
  const base = 'Map'+id+'-'+digest;
  const file = base+'.png';
  if (large && !existsSync(join(output,base))) {
    const temp = join(dirname(path),base);
    await sharp(path).png().tile({size:chunkSize,overlap:0,depth:'one',layout:'dz',skipBlanks:-1})
      .toFile(temp+'.dz');
    renameSync(join(temp+'_files','0'),join(output,base));
  }
  if (!existsSync(join(output,file))) writeFileSync(join(output,file),data,{flag:'wx'});
  return {image:'/imports/'+file,chunkSize:large ? chunkSize : undefined};
}
