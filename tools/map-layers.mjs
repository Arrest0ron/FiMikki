import sharp from 'sharp';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {crc32,inflateSync} from 'node:zlib';
import {asset,publishMap} from './map-render.mjs';
import {conditions,events,lowerIndex,mapFields} from './lcf.mjs';
import {pageMatches} from './event-defaults.mjs';

// Each source plane has its own Above bit. Always copy the real alpha,
// including the discontinuous outline of a shelf, never the entire composite.
export function priorities(fields,chip,width,height) {
  const lower=fields.get(71),upper=fields.get(72);
  const flags=new Uint8Array(width*height);
  const low=chip.get(4),high=chip.get(5);
  for (let k=0;k<flags.length;k++) {
    if (low?.[lowerIndex(lower.readUInt16LE(k*2))]&16) flags[k]|=1;
    if (high?.[upper.readUInt16LE(k*2)-10000]&16) flags[k]|=2;
  }
  return flags;
}

export function splitLayers(width,flags,lower,upper,background) {
  const stride=width*16*4;
  const front=Buffer.alloc(lower.length);
  const ground=background ?? Buffer.alloc(lower.length);
  let pixels=0;
  for (let k=0;k<flags.length;k++) {
    const start=Math.floor(k/width)*16*stride+(k%width)*64;
    const bottom=flags[k]&1 ? front : ground;
    const top=flags[k]&2 ? front : ground;
    for(let row=start;row<start+16*stride;row+=stride) {
      for(let p=row;p<row+64;p+=4) {
        // lmu2png uses binary transparency for RPG Maker tile layers.
        if(lower[p+3]) bottom.writeUInt32LE(lower.readUInt32LE(p),p);
        if(upper[p+3]) top.writeUInt32LE(upper.readUInt32LE(p),p);
        if(front[p+3]) pixels++;
      }
    }
  }
  return {ground,front,pixels};
}

// In indexed character sheets only palette entry zero is transparent.
// Supply an explicit tRNS chunk so duplicate RGB values remain distinct.
function transparent(bytes) {
  if (bytes[25]!==3) return bytes;
  let pos=8;
  while (pos+12<=bytes.length) {
    const type=bytes.toString('ascii',pos+4,pos+8);
    if(type==='tRNS') return bytes;
    if(type==='IDAT') {
      const chunk=Buffer.alloc(13);
      chunk.writeUInt32BE(1); chunk.write('tRNS',4);
      chunk.writeUInt32BE(crc32(chunk.subarray(4,9)),9);
      return Buffer.concat([bytes.subarray(0,pos),chunk,bytes.subarray(pos)]);
    }
    pos+=bytes.readUInt32BE(pos)+12;
  }
  return bytes;
}

export async function sheetPixels(file) {
  const b=readFileSync(file);
  if(file.endsWith('.png'))return sharp(transparent(b)).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const xyz=b.toString('ascii',0,4)==='XYZ1';
  const width=xyz?b.readUInt16LE(4):b.readInt32LE(18);
  const height=xyz?b.readUInt16LE(6):b.readInt32LE(22);
  if(width<=0 || height<=0 || width*height>4000000 ||
    (!xyz && (b.toString('ascii',0,2)!=='BM'||b.readUInt16LE(28)!==8||b.readUInt32LE(30)!==0)))
    throw Error('Unsupported indexed sheet '+file);
  const source=xyz?inflateSync(b.subarray(8),{maxOutputLength:768+width*height}):b;
  const start=xyz?768:b.readUInt32LE(10),stride=xyz?width:Math.ceil(width/4)*4;
  if(start+stride*height>source.length)throw Error('Truncated sheet '+file);
  const data=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=source[start+(xyz?y:height-1-y)*stride+x];
    if(!i)continue;
    const p=xyz?i*3:14+b.readUInt32LE(14)+i*4,k=(y*width+x)*4;
    data[k]=source[p+(xyz?0:2)];
    data[k+1]=source[p+1];
    data[k+2]=source[p+(xyz?2:0)];
    data[k+3]=255;
  }
  return {data,info:{width,height,channels:4}};
}

// The tissue effect parks five sprites on labelled placeholders until activated.
// Other frames on these sheets include real characters and moving tissues.
export function isEventMarker(name,index,direction,pattern) {
  if(/^#(?:System_EVicon|null$)/i.test(name))return true;
  return direction===0 && pattern===0 && (
    (/^effect-tesyu$/i.test(name) && index===7) ||
    (/^effect-tesyu2$/i.test(name) && (index===6 || index===7))
  );
}

export async function eventAtlas(root,room,fields,db,output) {
  const frames=[],objects=[],indices=new Map(),sheets=new Map(),missing=new Set();
  for(const {x,y,pages} of events(fields)) {
    if(x>=room.width || y>=room.height) continue;
    const page=pages.slice().reverse().find(p=>pageMatches(conditions(p))!==false);
    if(!page || !pageMatches(conditions(page)))continue;
    const name=db.decoder.decode(page.get(21)),index=page.get(22)?.[0] ?? 0;
    const direction=page.get(23)?.[0] ?? 2,pattern=page.get(24)?.[0] ?? 1;
    const layer=page.get(34)?.[0] ?? 0;
    if(!name && !index || isEventMarker(name,index,direction,pattern))continue;
    const sheetName=name || room.chipset;
    if(!sheetName || /[\\/:]/.test(sheetName)) continue;
    const file=asset(root,name?'CharSet':'ChipSet',sheetName);
    if(!file){missing.add(sheetName);continue;}
    const key=[file,index,direction,pattern].join('|');
    if(!indices.has(key)) {
      indices.set(key,-1);
      if(!sheets.has(file))sheets.set(file,await sheetPixels(file));
      const {data,info}=sheets.get(file);
      const w=name?24:16,h=name?32:16;
      const left=name ? (index%4*3+pattern)*24 : (index<48 ? 18+index%6 : 24+index%6)*16;
      const top=name ? (Math.floor(index/4)*4+direction)*32 : Math.floor((index+48)%96/6)*16;
      if(left+w>info.width||top+h>info.height||info.channels!==4){missing.add(sheetName);continue;}
      const frame=Buffer.alloc(24*32*4);
      let visible=false;
      for(let dy=0;dy<h;dy++){
        const src=((top+dy)*info.width+left)*4;
        const dst=((32-h+dy)*24+(24-w)/2)*4;
        data.copy(frame,dst,src,src+w*4);
        for(let i=dst+3;i<dst+w*4;i+=4)if(frame[i])visible=true;
      }
      if(visible){indices.set(key,frames.length);frames.push(frame);}
    }
    const frame=indices.get(key);
    if(frame>=0)objects.push({x,y,layer,frame,translucent:page.get(25)?.[0]===1 || undefined});
  }
  if(missing.size) console.error('Missing event art',room.id,[...missing].join(', '));
  if(!frames.length)return {};
  const width=32*24,height=Math.ceil(frames.length/32)*32;
  const data=Buffer.alloc(width*height*4);
  frames.forEach((frame,i)=>{
    for(let r=0;r<32;r++)frame.copy(data,((Math.floor(i/32)*32+r)*width+i%32*24)*4,r*96,r*96+96);
  });
  const image='events-'+createHash('sha256').update(data).digest('hex').slice(0,16)+'.png';
  if(!existsSync(join(output,image)))await sharp(data,{raw:{width,height,channels:4}}).png().toFile(join(output,image));
  return {eventAtlas:'/imports/'+image,objects};
}

export async function renderLayers(root,file,room,db,output,temp) {
  const {fields,width,height,chipset}=mapFields(join(root,file));
  const result=await eventAtlas(root,room,fields,db,output);
  const chip=db.chips.get(chipset);
  if(!chip || !asset(root,'ChipSet',room.chipset))return result;
  const flags=priorities(fields,chip,width,height);
  const raw={width:width*16,height:height*16,channels:4};
  const path=join(temp,'plane.png');
  async function plane(...args) {
    execFileSync(join(root,'lmu2png.exe'),['--encoding','932','--no-events',...args,'--output',path,file],
      {cwd:root,windowsHide:true,timeout:120000,stdio:'pipe'});
    const {data,info}=await sharp(path).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    if(info.width!==raw.width || info.height!==raw.height || info.channels!==4)throw Error('Invalid plane '+file);
    return data;
  }
  const splitLower=flags.some(v=>v&1);
  const lower=await plane('--no-uppertiles',...splitLower?['--no-background']:[]);
  const upper=await plane('--no-lowertiles','--no-background');
  const bg=splitLower && room.panorama ? await plane('--no-uppertiles','--no-lowertiles') : undefined;
  const {ground,front,pixels}=splitLayers(width,flags,lower,upper,bg);
  if(!pixels)return result;
  async function save(data,suffix){
    await sharp(data,{raw}).png().toFile(path);
    return (await publishMap(path,output,room.id.slice(4)+suffix)).image;
  }
  result.ground=await save(ground,'g');
  result.front=await save(front,'f');
  return result;
}
