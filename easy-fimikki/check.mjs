import WebSocket from 'ws';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {mapFields,events,decodeCommands} from '../tools/lcf.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const url='http://127.0.0.1:5186';
const peers=[0,1].map(()=>new WebSocket(url.replace('http','ws'),{origin:url}));
await Promise.all(peers.map(p=>once(p,'open')));
const send=(p,kind,x,y)=>p.send(JSON.stringify({kind,x,y,map:2}));
const receive=p=>once(p,'message',{signal:AbortSignal.timeout(5000)}).then(([data])=>JSON.parse(data));
for(const p of peers){send(p,'join');await receive(p)}
for(const [kind,x,y] of [['chair',9,7],['npc',10,8]]){
 const both=Promise.all(peers.map(receive));send(peers[0],kind,x,y);
 const [a,b]=await both;assert.deepEqual(a,b);assert.ok(a.peers>=2);
 assert.ok(a.items.some(i=>i.kind===kind&&i.x===x&&i.y===y));
}
for(const p of peers)p.close();
const r=await fetch(url+'/games/lab/Map0002.lmu');assert.ok(r.ok);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'easy-lab-'));
const file=path.join(tmp,'test.lmu');
try{
 fs.writeFileSync(file,Buffer.from(await r.arrayBuffer()));
 const list=events(mapFields(file).fields);
 for(const [x,y,name] of [[9,7,'doctor_部屋椅子'],[10,8,'noraneko']]){
   const page=list.findLast(e=>e.x===x&&e.y===y).pages[0];
   assert.equal(new TextDecoder('shift_jis').decode(page.get(21)),name);
   assert.equal(page.get(34)[0],1);
   assert.equal(decodeCommands(page.get(52))[0].code,10110);
 }
 console.log('Workshop synchronization and both native events passed');
}finally{fs.rmSync(file,{force:true});fs.rmdirSync(tmp)}
