import fs from 'node:fs';
import {join} from 'node:path';
import {mapFields} from '../tools/lcf.mjs';

const concat=(...args)=>Buffer.concat(args);
function num(n){
 const bytes=[n&127];
 while(n>>>=7)bytes.unshift(128|(n&127));
 return Buffer.from(bytes);
}
function chunk(id,b){return concat(num(id),num(b.length),b)}
function grid(value){
 const b=Buffer.alloc(600);
 for(let i=0;i<600;i+=2)b.writeUInt16LE(value,i);
 return b;
}
// Reserve distinct map IDs in the virtual LMT so that connected clients already
// have new rooms indexed. The server activates slots only when users create them.
export function customWorlds(root,cache){
 const original=fs.readFileSync(join(root,'RPG_RT.lmt'));
 let p=0;
 function read(){
   let n=0;
   for(let i=0;i<5 && p<original.length;i++){
     const v=original[p++];n=n*128+(v&127);if(v<128)return n;
   }
   throw Error('Bad map tree');
 }
 function skip(){const length=read();p+=length}
 skip();
 const start=p,count=read(),first=p;
 let highest=0;
 for(let i=0;i<count;i++){
   highest=Math.max(highest,read());
   while(read())skip();
 }
 const end=p,orderCount=read(),orderStart=p;
 for(let i=0;i<orderCount;i++)read();
 const ids=Array.from({length:128},(_,i)=>Math.max(8000,highest+1)+i);
 if(ids.at(-1)>9999)throw Error('Insufficient custom map IDs');
 const records=ids.map(id=>{
   const name='Map'+id+'.lmu';
   if(cache[name.toLowerCase()])throw Error('Map conflict '+name);
   cache[name.toLowerCase()]=name;
   return concat(num(id),chunk(1,Buffer.from('Workshop '+id)),chunk(2,num(0)),chunk(3,num(0)),num(0));
 });
 const tree=concat(original.subarray(0,start),num(count+ids.length),original.subarray(first,end),
   ...records,num(orderCount+ids.length),original.subarray(orderStart,p),...ids.map(num),original.subarray(p));
 const {fields,chipset}=mapFields(join(root,'Map0002.lmu'));
 const room=concat(num(10),Buffer.from('LcfMapUnit'),chunk(1,num(chipset)),chunk(2,num(20)),chunk(3,num(15)),
   chunk(71,grid(fields.get(71).readUInt16LE(2*(7*20+7)))),chunk(72,grid(10000)),chunk(81,num(0)),num(0));
 return {tree,ids,room};
}
