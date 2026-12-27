// Integration check for the published FiMikki starting region. No live player saves.
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {MAP_CELL,STEP_DURATION_MS} from '@fimikki/shared';
import assert from 'node:assert/strict';
import {audit,route} from './core-routes.mjs';

const rooms=JSON.parse(readFileSync('client/public/imports/catalog.json'));
const cases=audit(rooms);
assert.equal(new Set(rooms[10].doors.map(d=>d.targetRoomId)).size,25);
assert.equal(cases.length,38);
const server=spawn(process.execPath,['server/dist/index.js'],{
  env:{...process.env,FIMIKKI_DATA_DIR:mkdtempSync(join(tmpdir(),'fimikki-core-')),PORT:'0',FIMIKKI_HOST:'127.0.0.1'},
  stdio:['ignore','pipe','inherit']
});
async function check(port,{id,door,out,back},index) {
  assert(out,'unreachable '+id+' '+door.id);
  if (!(id===2 && out.to==='lmu_5')) assert(back,'no return '+out.to);
  const ws=new WebSocket('ws://127.0.0.1:'+port);
  let player;
  function send(msg,type) {
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Timeout '+JSON.stringify(msg))),7500);
      ws.onmessage=e=>{
        const m=JSON.parse(e.data);
        if(m.type==='welcome')player=m.playerId;
        if(m.type==='error'){clearTimeout(timer);reject(Error(m.message));return;}
        if(m.type!==type || m.playerId && m.playerId!==player)return;
        clearTimeout(timer);
        resolve(m);
      };
      ws.send(JSON.stringify(msg));
    });
  }
  async function travel(r) {
    for(const [x,y,direction] of r.walk) {
      const m=await send({type:'move',x:x*MAP_CELL,y:y*MAP_CELL,direction},'player_moved');
      assert(!m.correction,'rejected step '+r.room+' '+x+','+y);
      await wait(STEP_DURATION_MS+5);
    }
    const m=await send({type:'use_door',doorId:r.door},'room_state');
    assert.equal(m.state.roomId,r.to);
    const pos=m.players.find(p=>p.id===player).position;
    assert.deepEqual([pos.x/MAP_CELL,pos.y/MAP_CELL],r.landing);
  }
  try {
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    await send({type:'join',name:'Walker'+index},'room_state');
    await send({type:'visit_map',mapId:'lmu_'+id},'room_state');
    const room=rooms[id];
    const start=route(room,[room.spawnX,room.spawnY],door,out.dir);
    assert.deepEqual(start?.landing,out.landing);
    await travel(start);
    if(back)await travel(back);
    console.log('PASS',id,door.id,out.dir,out.to,out.landing.join(','),back?.door ?? 'one-way');
  } finally {ws.close();}
}
try {
  const port=await new Promise((resolve,reject)=>{
    server.once('exit',()=>reject(Error('Server exited')));
    server.stdout.on('data',d=>{const m=String(d).match(/localhost:(\d+)/);if(m)resolve(m[1]);});
  });
  const queue=cases.entries();
  await Promise.all(Array.from({length:12},async()=>{
    for(const [index,test] of queue)await check(port,test,index);
  }));
  console.log(cases.length,'outbound checks and',cases.filter(c=>c.back).length,'returns passed');
}finally{server.kill();}
