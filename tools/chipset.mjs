import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

// RPG Maker uses palette entry zero as the transparent color on upper tiles.
export async function extractSheet(root, name, output) {
  if (!name || /[\\/:]/.test(name)) return;
  const path = join(root, 'ChipSet', name+'.png');
  if (!existsSync(path)) return;
  const bytes = readFileSync(path);
  const {data,info} = await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if (info.width !== 480 || info.height !== 256) return;
  const first = bytes.indexOf('PLTE') + 4;
  const cells = [];
  const seen = new Set();
  for (let y=0;y<16;y++) for (let x=0;x<30;x++) {
    const hash = createHash('sha256');
    let visible = false;
    for (let row=0;row<16;row++) {
      const start = ((y*16+row)*480+x*16)*4;
      for (let i=start;i<start+64;i+=4) {
        if (x >= 18 && first>3 && data[i]===bytes[first] && data[i+1]===bytes[first+1] &&
            data[i+2]===bytes[first+2]) data[i+3]=0;
        visible ||= !!data[i+3];
      }
      hash.update(data.subarray(start,start+64));
    }
    const key = hash.digest('hex');
    if (visible && !seen.has(key)) cells.push(y*30+x);
    seen.add(key);
  }
  const id = 'chip_'+createHash('sha256').update(data).digest('hex').slice(0,16);
  const file = id+'.png';
  if (!existsSync(join(output,file))) {
    const png = await sharp(data,{raw:{width:480,height:256,channels:4}}).png().toBuffer();
    writeFileSync(join(output,file),png);
  }
  return {id,name,cells,image:'/imports/'+file};
}
