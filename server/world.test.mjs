import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOMS } from '@fimikki/shared';
import { WorldGraph } from './dist/world.js';

const dir=mkdtempSync(join(tmpdir(),'fimikki-world-'));
try {
  function prepare() {
    const maps=new Map();
    for (let n=1;n<5;n++) {
      const id='lmu_'+n;
      const room={id,name:id,spawnX:2,spawnY:2,width:5,height:5,doors:[]};
      if (n===3) {
        room.transfers=[{id:7,x:0,y:0,target:1,tx:2,ty:2,trigger:1,direct:true},
          {id:8,x:1,y:0,target:2,tx:1,ty:1,trigger:0,direct:false}];
        room.doors.push({id:'transfer_7',gridX:0,gridY:0,width:1,height:1,targetRoomId:'lmu_1',targetGridX:2,targetGridY:2});
      }
      maps.set(id,room);
      ROOMS[id]={...room,collision:Array.from({length:5},()=>Array(5).fill(0))};
    }
    return new WorldGraph(dir,maps,(id,x,y)=>ROOMS[id].collision[y]?.[x]===0);
  }
  let graph=prepare();
  const from='lmu_1';
  const link={kind:'link',from,to:'lmu_2',x:2,y:3,tx:2,ty:2};
  graph.edit(0,link);
  assert.throws(()=>graph.edit(0,link),/changed/);
  assert.throws(()=>graph.edit(1,link),/free tile/);
  assert.throws(()=>graph.edit(1,{...link,tx:-1}),/Arrival blocked/);
  assert.throws(()=>graph.edit(1,{...link,x:-1}),/Exit blocked/);
  graph.edit(1,{kind:'level',from,depth:2,oddity:15});
  graph.edit(2,{kind:'branch',from});
  graph.edit(3,{kind:'branch',from});
  graph=prepare();
  const node=id=>graph.snapshot().nodes.find(n=>n.id===id);
  assert.equal(node(from).doors.length,3);
  assert.equal(node('lmu_4').depth,4);
  assert.equal(node('lmu_4').oddity,35);
  assert.equal(node('lmu_4').doors[0].targetRoomId,'lmu_2');
  const door=node(from).doors.find(d=>d.id.startsWith('custom_')).id;
  graph.edit(4,{kind:'remove',from,door});
  assert.equal(node(from).doors.length,2);
  assert.equal(node('lmu_3').transfers.length,2);
  assert(!node('lmu_3').doors.some(d=>d.id==='transfer_8'));
  graph.edit(5,{kind:'remove',from:'lmu_3',door:'transfer_7'});
  graph=prepare();
  assert(!node('lmu_3').doors.some(d=>d.id==='transfer_7'));
  assert.equal(node('lmu_3').transfers.length,2);
  graph.edit(6,{kind:'link',from:'lmu_3',to:'lmu_2',x:0,y:0,tx:1,ty:1});
  assert(node('lmu_3').doors.some(d=>d.gridX===0 && d.gridY===0 && d.targetRoomId==='lmu_2'));
  assert.throws(()=>graph.edit(7,{kind:'remove_map',from:'lower_room'}),/Only imported/);
  const routes=node('lmu_2').doors;
  graph.edit(7,{kind:'remove_map',from:'lmu_2'});
  graph=prepare();
  assert.equal(node('lmu_2'),undefined);
  assert(graph.removed('lmu_2'));
  assert(graph.snapshot().nodes.every(n=>n.doors.every(d=>d.targetRoomId!=='lmu_2')));
  assert.throws(()=>graph.edit(8,{...link,x:4,y:4}),/open floor/);
  graph.edit(8,{kind:'restore_map',from:'lmu_2'});
  assert.deepEqual(node('lmu_2').doors,routes);
  assert(node('lmu_3').doors.some(d=>d.targetRoomId==='lmu_2'));
  const music={kind:'music',from,cue:{name:'bgm_007',url:'/audio/bgm_007.mp3',volume:37,pitch:90,pan:20,fade:1200}};
  assert.throws(()=>graph.edit(9,{...music,cue:{...music.cue,url:'https://invalid.example'}}),/library/);
  assert.throws(()=>graph.edit(9,{...music,cue:{...music.cue,pitch:0}}),/settings/);
  graph.edit(9,music);
  graph=prepare();
  assert.deepEqual(node(from).musicOverride,music.cue);
  graph.edit(10,{...music,cue:{name:'(OFF)'}});
  assert.equal(node(from).musicOverride.name,'(OFF)');
  graph.edit(11,{...music,cue:null});
  assert.equal(node(from).musicOverride,undefined);
  console.log('Music revisions, validation, persistence, silence and reset passed');
  console.log('World editor validation, branch generation, return links and persistence passed');
} finally { rmSync(dir,{recursive:true,force:true}); }
