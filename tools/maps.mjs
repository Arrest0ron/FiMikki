import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { prepareFloor, renderMap, publishMap } from './map-render.mjs';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { extractSheet } from './chipset.mjs';
import sharp from 'sharp';
import { project, inspectMap, connectRooms, mapFields, transfers } from './lcf.mjs';
import { renderLayers } from './map-layers.mjs';
import { importMusic } from './music.mjs';
import { planNetwork, enableNetwork } from './connected.mjs';

const { values, positionals: [action, ...ids] } = parseArgs({
  allowPositionals: true, options: { source: {type:'string'}, replace: {type:'boolean'}, spawn: {type:'string'} }
});
const output = resolve('client/public/imports');
const manifest = join(output, 'catalog.json');
const previous = existsSync(manifest) ? readFileSync(manifest,'utf8') : '{}';
const rooms = JSON.parse(previous);
function discover(dir, depth = 3) {
  if (existsSync(join(dir,'RPG_RT.lmt'))) return [dir];
  if (!depth) return [];
  return readdirSync(dir,{withFileTypes:true})
    .filter(d => d.isDirectory() && !d.name.startsWith('.') && !['node_modules','client','server','shared','dist'].includes(d.name))
    .flatMap(d => discover(join(dir,d.name),depth-1));
}

async function main() {
  const sources = values.source ? [resolve(values.source)] : discover(process.cwd());
  if (sources.length !== 1) throw Error('Specify --source <folder containing RPG_RT.lmt>');
  const [root] = sources;
  const db = project(root);
  const files = new Map();
  for (const file of readdirSync(root)) {
    const m = /^map(\d+)\.lmu$/i.exec(file);
    if (m) files.set(Number(m[1]),file);
  }
  const name = id => db.names.get(id) || files.get(id);
  if (action === 'list') {
    console.log(JSON.stringify([...files.keys()].sort((a,b)=>a-b).map(id=>[id,name(id)])));
    return;
  }
  if (action === 'preview') {
    const dir = resolve('previews/lmu/thumbs',createHash('sha256').update('932-v2:'+root).digest('hex').slice(0,12));
    mkdirSync(dir,{recursive:true});
    const result = {};
    for (const raw of ids) {
      const id = Number(raw);
      if (!files.has(id)) { result[id]={error:'Unknown map'}; continue; }
      const thumb = join(dir,id+'.json');
      const path = join(dir,process.pid+'-'+id+'.png');
      try {
        if (existsSync(thumb)) {
          result[id] = JSON.parse(readFileSync(thumb,'utf8'));
          continue;
        }
        const map = prepareFloor(inspectMap(join(root,files.get(id)),db));
        const note = await renderMap(root,files.get(id),map,path,30000);
        const image = await sharp(path).resize(288,180,{fit:'inside',withoutEnlargement:true}).webp().toBuffer();
        const warning = [note,map.openFloor && 'Open floor · edit collision with M'].filter(Boolean).join(' · ');
        result[id] = {image:image.toString('base64'),warning};
        writeFileSync(thumb,JSON.stringify(result[id]));
      } catch (error) {
        result[id] = {error:error.message};
      } finally { rmSync(path,{force:true}); }
    }
    console.log(JSON.stringify(result));
    return;
  }
  if (action === 'catalog') {
    const rows = [...files.keys()].sort((a,b)=>a-b).map(id => [id,name(id),rooms[id]?.image]);
    mkdirSync('previews/lmu',{recursive:true});
    const html = readFileSync('tools/catalog.html','utf8');
    writeFileSync('previews/lmu/catalog.html',html.replace('/*DATA*/',()=>JSON.stringify(rows).replaceAll('<','\\u003c')));
    console.log(rows.length,'maps in previews/lmu/catalog.html');
    return;
  }
  if (action==='layers') {
    const temp=mkdtempSync(resolve('.layers-'));
    try {
      for(const [key,room] of Object.entries(rooms)) {
        const file=files.get(Number(key));
        if(!file)throw Error('Missing source for '+key);
        console.log('Regenerating '+key);
        const path=join(temp,'overview.png');
        await renderMap(root,file,room,path,120000);
        Object.assign(room,await publishMap(path,output,key));
        room.layers=await renderLayers(root,file,room,db,output,temp);
      }
      if(readFileSync(manifest,'utf8')!==previous)throw Error('Catalog changed during regeneration');
      const next=join(temp,'catalog.json');
      writeFileSync(next,JSON.stringify(rooms));
      renameSync(next,manifest);
    } finally { rmSync(temp,{recursive:true,force:true}); }
    return;
  }
  if (action==='music') {
    await importMusic(rooms,root,files,db,output);
    if (readFileSync(manifest,'utf8')!==previous) throw Error('Catalog changed during music import');
    const next=manifest+'.'+process.pid+'.tmp';
    writeFileSync(next,JSON.stringify(rooms));
    renameSync(next,manifest);
    return;
  }
  const network = action==='network' || action==='plan';
  if (!['inspect','import'].includes(action) && !network || !ids.length)
    throw Error('Use catalog, inspect <ids>, import <ids> or plan/network <start> <depth>');
  if (values.spawn !== undefined && (network || ids.length !== 1 || !/^\d+,\d+$/.test(values.spawn))) throw Error('Use --spawn X,Y with one map');
  if (network && (ids.length!==2 || ids.some(id=>!/^\d+$/.test(id)) || values.replace))
    throw Error('Use plan/network <start> <depth> without --replace');
  // Rescan old event metadata without re-rendering artwork or changing layouts.
  if (network) for (const [key,room] of Object.entries(rooms)) {
    if (files.has(Number(key)))
      room.links=transfers(mapFields(join(root,files.get(Number(key)))).fields,db);
  }
  const plan = network ? planNetwork(Number(ids[0]),Number(ids[1]),id=>{
    if (rooms[id]) return {...rooms[id],existing:true};
    if (!files.has(id)) throw Error('Missing LMU file');
    const {fields}=mapFields(join(root,files.get(id)));
    return {name:name(id),existing:false,links:transfers(fields,db)};
  }) : undefined;
  if (action==='plan') { console.log(JSON.stringify(plan)); return; }
  const batch = plan ? plan.maps.filter(m=>!m.existing && !m.error) : ids.map(raw=>{
    const id=Number(raw);
    if (!/^\d+$/.test(raw) || !files.has(id)) throw Error('Unknown map '+raw);
    if (action==='import' && rooms[id] && !values.replace) throw Error('Already imported '+id+'. Use --replace to refresh');
    return {id};
  });
  if (action==='inspect') {
    for (const {id} of batch) {
      const {collision,passages,eventTiles,...info}=inspectMap(join(root,files.get(id)),db);
      console.log(id,name(id),info);
    }
    return;
  }
  mkdirSync(output,{recursive:true});
  const temp = mkdtempSync(resolve('.render-'));
  try {
    let count=0;
    for (const item of batch) {
      const {id}=item;
      if (network) console.error('Progress '+(++count)+' '+batch.length+' '+id);
      const path=join(temp,'render.png');
      try {
        const map=prepareFloor(inspectMap(join(root,files.get(id)),db),values.spawn?.split(',').map(Number));
        const {spawn:[spawnX,spawnY],...info}=map;
        const room={id:'lmu_'+id,name:name(id),...info,spawnX,spawnY,
          importDepth:item.level ?? rooms[id]?.importDepth,networkTargets:rooms[id]?.networkTargets};
        const note = await renderMap(root,files.get(id),room,path,120000);
        room.importNote = [note,room.openFloor && 'Open floor · edit collision with M'].filter(Boolean).join(' · ');
        Object.assign(room,await publishMap(path,output,id));
        room.sheet = await extractSheet(root,room.chipset,output);
        room.layers=await renderLayers(root,files.get(id),room,db,output,temp);
        rooms[id] = room;
      } catch (error) {
        if (!network) throw error;
        item.error=error.message;
      } finally { rmSync(path,{force:true}); }
    }
    if (plan) enableNetwork(rooms,plan);
    connectRooms(rooms);
    await importMusic(rooms,root,files,db,output);
    const next = join(temp,'catalog.json');
    writeFileSync(next,JSON.stringify(rooms));
    if ((existsSync(manifest) ? readFileSync(manifest,'utf8') : '{}')!==previous)
      throw Error('Another import changed the catalog. Scan again before importing.');
    renameSync(next,manifest);
    if (plan) console.log(JSON.stringify(plan));
    else console.log('Imported',ids.join(', '), '— restart the server and open Maps.');
  } finally {
    rmSync(temp,{recursive:true,force:true});
  }
}
main().catch(error => { console.error('Map error: '+error.message); process.exitCode = 1; });
