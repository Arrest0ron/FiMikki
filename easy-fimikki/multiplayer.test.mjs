import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import WebSocket from 'ws';
import {multiplayer} from './multiplayer.mjs';
import {mapFields,project} from '../tools/lcf.mjs';

const dir=fileURLToPath(new URL('.',import.meta.url));
const root=process.env.FIMIKKI_MAP_SOURCE||path.resolve(dir,'../ゆめ2っきver0.129d/ゆめ2っきver0.129d/ゆめ2っき');
const rooms=JSON.parse(fs.readFileSync(path.join(dir,'../client/public/imports/catalog.json')));
const paths=new Map(['Map0002.lmu','Map0005.lmu','CharSet/noraneko.png','CharSet/syujinkou1.png'].map(f=>[f,path.join(root,f)]));
test('Concurrent sessions, deltas, social isolation, conflicts, original maps and restart',{timeout:20000},async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ef-test-'));
 const start=()=>multiplayer({root,paths,rooms,cache:{},dbFile:path.join(temp,'state.db')});
 let api=start();
 const server=http.createServer();
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const host='127.0.0.1:'+server.address().port;
 const wss=api.attach(server,host);
 t.after(()=>{for(const c of wss.clients)c.terminate();wss.close();server.close();api.close();fs.rmSync(temp,{recursive:true})});
 async function open(token,delta=false){
   const ws=new WebSocket('ws://'+host,{origin:'http://'+host});
   const inbox=[];
   ws.on('message',raw=>inbox.push(JSON.parse(raw)));
   const send=m=>ws.send(JSON.stringify(m));
   const next=async type=>{
     while(!inbox.some(m=>m.type===type))await once(ws,'message',{signal:AbortSignal.timeout(2500)});
     return inbox.splice(inbox.findIndex(m=>m.type===type),1)[0];
   };
   await once(ws,'open');send({type:'hello',token,delta});
   const user=await next('welcome');
   return {ws,user,send,next,inbox};
 }
 const a=await open(),b=await open();
 assert.notEqual(a.user.token,b.user.token);
 for(const c of [a,b]){c.send({type:'join',map:2});assert.equal((await c.next('room')).chip,'genjitu beya')}
 const pose={type:'pose',map:2,x:10,y:7,face:2,speed:4,sprite:'syujinkou1',index:0,alpha:0,pose:1};
 a.send(pose);assert.equal((await b.next('peer')).x,10);
 a.send({type:'profile',name:'A',skin:'Cat'});await a.next('profile');assert.equal((await b.next('peer')).sprite,'noraneko');
 a.send({...pose,x:11,index:6,flash:[1,2,3,4,5]});const effect=await b.next('peer');
 assert.equal(effect.index,6);assert.equal(effect.sprite,'syujinkou1');assert.equal(effect.x,11);assert.deepEqual(effect.flash,[1,2,3,4,5]);
 const edit={type:'edit',map:2,x:8,y:8,kind:'chair'};
 for(const kind of ['chair','cat','visitor','lower','upper','portal']){
   a.send({...edit,kind,tile:kind==='lower'?5056:10000,target:5,tx:9,ty:12,text:'Hello',effect:'Telephone'});
   const result=await b.next('edits');assert.deepEqual(result,await a.next('edits'));
   assert.ok(result.items.some(i=>i.kind===kind));
   const item=result.items.find(i=>i.kind===kind);
   if(kind==='cat'||kind==='visitor')assert.deepEqual(item.effect,{sheet:'syujinkou1',index:1});
   else assert.equal(item.effect,undefined);
 }
 assert.equal(api.items(2).length,3);
 a.send({...edit,kind:'portal',target:5,tx:999,ty:1});await a.next('notice');
 a.send({...edit,kind:'upper',tile:5000});await a.next('notice');
 a.send({...edit,kind:'erase',slot:'upper'});assert.equal((await b.next('edits')).items.length,2);
 a.send({type:'say',map:2,text:'Test'});assert.equal((await b.next('say')).text,'Test');
 b.send({type:'join',map:5});await b.next('room');assert.equal((await a.next('gone')).id,b.user.id);
 a.send({...pose,x:12});a.send({type:'create',name:'House'});
 const dest=await a.next('travel');assert.equal(dest.map,8000);
 b.send({type:'say',map:5,text:'private'});await b.next('say');
 assert.equal(b.inbox.some(m=>m.type==='peer'||m.type==='edits'),false);
 assert.equal(a.inbox.some(m=>m.text==='private'),false);
 a.send({type:'join',map:8000});assert.equal((await a.next('room')).width,20);
 const again=await open(a.user.token);assert.equal(again.user.name,'A');assert.equal(again.user.skin,'Cat');
 fs.writeFileSync(path.join(temp,'Map8000.lmu'),api.world.room);
 const room=mapFields(path.join(temp,'Map8000.lmu'));assert.equal(room.fields.get(71).length,600);
 assert.equal(room.fields.get(71).readUInt16LE(0),4150);
 fs.writeFileSync(path.join(temp,'RPG_RT.lmt'),api.world.tree);
 fs.copyFileSync(path.join(root,'RPG_RT.ldb'),path.join(temp,'RPG_RT.ldb'));
 const tree=project(temp);assert.equal(tree.names.get(8000),'Workshop 8000');assert.ok(tree.names.has(2));
 assert.deepEqual(again.user.previous,{map:2,x:12,y:7});
 const d=await open(null,true);
 d.send({type:'join',map:5});await d.next('room');
 b.send({...pose,map:5});const full=await d.next('peer');
 b.send({...pose,map:5,x:11});const delta=await d.next('delta');
 assert.deepEqual(delta,{type:'delta',id:b.user.id,x:11});
 console.log('Pose bytes',JSON.stringify(full).length,'delta',JSON.stringify(delta).length);
 b.send({type:'action',map:5,action:1});assert.equal((await d.next('action')).action,1);
 b.send({...pose,map:5,x:1234});
 d.send({...pose,map:5,x:1});
 b.send({type:'say',channel:'near',map:5,text:'far away'});await b.next('say');
 b.send({type:'say',channel:'private',map:5,to:a.user.id,text:'secret'});
 assert.equal((await a.next('say')).text,'Test');
 assert.equal((await a.next('say')).text,'secret');
 b.send({type:'party',to:a.user.id});await a.next('ask');
 a.send({type:'accept',kind:'invite',to:b.user.id});
 a.send({type:'say',channel:'party',map:8000,text:'allies'});
 assert.equal((await a.next('say')).text,'allies');
 while((await b.next('say')).text!=='allies'){}
 b.send({type:'say',map:5,text:'barrier'});
 assert.equal((await d.next('say')).text,'barrier');
 assert.equal(d.inbox.some(m=>m.type==='delta'&&m.x===1234),false);
 const note={...edit,map:5,kind:'note',text:'one'};
 b.send(note);await b.next('edits');d.send({...note,text:'two'});await d.next('edits');await b.next('edits');
 b.send({type:'undo',map:5});await b.next('notice');
 assert.equal(api.items(5)[0].text,'two');
 d.send({type:'undo',map:5});await b.next('edits');
 assert.equal(api.items(5)[0].text,'one');
 const crowd=await Promise.all(Array.from({length:24},()=>open(null,true)));
 for(const p of crowd)p.send({type:'join',map:2});
 await Promise.all(crowd.map(p=>p.next('room')));
 for(const p of crowd)p.send(pose);
 async function drain(p,type,n){
   for(let i=0;i<n;i++)await p.next(type);
 }
 await Promise.all(crowd.map(p=>drain(p,'peer',23)));
 const startTime=performance.now();
 for(const p of crowd)for(let i=0;i<8;i++)p.send({...pose,x:11+i%2});
 await Promise.all(crowd.map(p=>drain(p,'delta',8*23)));
 console.log('24-client loopback, 4416 delivered pose deltas in ms',Math.round(performance.now()-startTime));
 assert.ok(fs.readdirSync(temp).some(f=>f.endsWith('.bak')));
 api.close();api=start();assert.equal(api.items(2).length,2);assert.equal(api.details(8000).height,15);
});
