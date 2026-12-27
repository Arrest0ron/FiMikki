import {mapMusic,analyzeMusic} from './music.mjs';
import {priorities,splitLayers,isEventMarker} from './map-layers.mjs';
import assert from 'node:assert/strict';
assert.ok(isEventMarker('effect-tesyu',7,0,0));
assert.ok(isEventMarker('effect-tesyu2',6,0,0));
assert.ok(isEventMarker('effect-tesyu2',7,0,0));
assert.ok(!isEventMarker('effect-tesyu2',7,3,0));
assert.ok(!isEventMarker('effect-tesyu',1,2,0));
assert.ok(!isEventMarker('portal',7,0,0));
import { eventGeometry, chooseSpawn, connectRooms, inspectMap } from './lcf.mjs';
import { planNetwork, enableNetwork } from './connected.mjs';
import { evaluateDefaults } from './event-defaults.mjs';
import sharp from 'sharp';
import { renderMap, publishMap, prepareFloor } from './map-render.mjs';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The same upper graphic can be foliage, an ordinary tile, or transparent.
const tileIds=arr=>{const b=Buffer.alloc(arr.length*2);arr.forEach((v,i)=>b.writeUInt16LE(v,i*2));return b;};
const flags=priorities(new Map([[71,tileIds([5000,5001,5001,5000])],[72,tileIds([10000,10000,10001,10001])]]),
  new Map([[4,[...Array(18).fill(0),0,16]],[5,[31,0]]]),4,1);
assert.deepEqual([...flags],[2,3,1,0]);
const plane=color=>Buffer.alloc(64*16*4,Buffer.from([...color,255]));
const lower=plane([20,10,5]),upper=plane([10,30,50]),sky=plane([1,2,3]);
upper.fill(0,4,8);
const split=splitLayers(4,flags,lower,upper,sky);
assert.equal(split.front[0],10);
assert.equal(split.front[7],0);
assert.equal(split.ground[4],20);
assert.equal(split.ground[64],1);
assert.equal(split.front[128],20);
assert.equal(split.ground[128],10);
assert.equal(split.front[195],0);
assert.equal(split.ground[192],10);
console.log('Lower and upper tile priority, transparent cutouts and panorama passed');
assert.equal(chooseSpawn([[1]]), null);
assert.deepEqual(chooseSpawn([[0,1,0,0,0]]), [3,0]);
const tree=new Map([[1,{mode:2,name:'theme',volume:70}],[2,{mode:0,parent:1}],[3,{mode:0,parent:3}]]);
assert.equal(mapMusic(2,tree).cue.volume,70);
assert.equal(mapMusic(3,tree).mode,'unknown');
const commands=[
  {code:11520,args:[700],indent:0},
  {code:10810,args:[2,4,5],indent:0},
  {code:11510,args:[200,55,80,40],text:Buffer.from('arrival'),indent:0}
];
const score=analyzeMusic(1,{doors:[{id:'transfer_9',targetRoomId:'lmu_2',targetGridX:4,targetGridY:5}]},
  new Map([[9,[{trigger:0,commands}]]]),{music:tree,decoder:new TextDecoder()});
assert.equal(score.routes.transfer_9.fadeOut,700);
assert.deepEqual(score.routes.transfer_9.cue,{name:'arrival',volume:55,pitch:80,pan:40,fade:200});
console.log('Music inheritance, cycle and arrival settings passed');
const dir = mkdtempSync(join(tmpdir(),'fimikki-map-'));
try {
  const path = join(dir,'fixture.lmu');
  // Two floor tiles and one wall. Transparent upper tiles defer to the lower layer.
  const bytes = Buffer.from([10,...Buffer.from('LcfMapUnit'),2,1,3,3,1,1,
    71,6,136,19,137,19,138,19,72,6,16,39,16,39,16,39,0]);
  writeFileSync(path,bytes);
  const chip = new Map([[4,[...Array(18).fill(0),15,0,8]],[5,[31]]]);
  const db = {chips:new Map([[1,chip]]), decoder:new TextDecoder()};
  const map = inspectMap(path,db);
  assert.deepEqual(map.collision,[[0,1,0]]);
  assert.equal(map.partial,1);
  assert.equal(map.passages[2],8);
  const tileEvent=(id,layer,tile=0)=>({id,x:0,y:0,pages:[new Map([[34,Buffer.from([layer])],[22,Buffer.from([tile])]])]});
  const tileChip=new Map([[5,[0,3,8,31]]]);
  assert.equal(eventGeometry([tileEvent(1,0,1),tileEvent(2,0,2)],tileChip,1,1).get(0),8);
  assert.equal(eventGeometry([tileEvent(1,0,3)],tileChip,1,1).size,0);
  assert.equal(eventGeometry([tileEvent(1,1),tileEvent(2,0,1)],tileChip,1,1).get(0),0);
  assert.equal(eventGeometry([tileEvent(1,2)],tileChip,1,1).size,0);
  const off=tileEvent(1,1);
  off.pages[0].set(2,Buffer.from([1,1,1,0]));
  assert.equal(eventGeometry([off],tileChip,1,1).size,0);
  writeFileSync(path,bytes.subarray(0,-3));
  assert.throws(()=>inspectMap(path,db),/Truncated/);
  const link = {id:1,x:0,y:0,target:2,tx:2,ty:0,direct:true};
  const rooms = {1:{...map,id:'lmu_1',links:[link]}};
  connectRooms(rooms);
  assert.equal(rooms[1].doors.length,0);
  rooms[2] = {...map,id:'lmu_2'};
  connectRooms(rooms);
  assert.equal(rooms[1].doors[0].targetRoomId,'lmu_2');
  for (const links of [[link,link],[{...link,direct:false}],[{...link,tx:1}]]) {
    rooms[1].links = links;
    connectRooms(rooms);
    assert.equal(rooms[1].doors.length,0);
  }
  const jump=(link,indent=0)=>({code:10810,link,indent,args:[]});
  const branch=(args,indent=0)=>({code:12010,indent,args});
  const other={...link,target:3};
  const balcony={...link,direct:false,trigger:1};
  evaluateDefaults([
    {commands:[branch([6,10001,0]),jump(balcony,1),{code:22011,indent:0}]},
    {flags:1,commands:[jump(other)]}
  ]);
  assert.equal(other.evaluation,'inactive');
  assert.deepEqual(balcony.directions,['up']);
  const source={...rooms[1],links:[balcony,other],networkTargets:[2,3]};
  connectRooms({1:source,2:rooms[2]});
  assert.equal(source.doors[0].targetRoomId,'lmu_2');
  assert.deepEqual(source.doors[0].directions,['up']);
  evaluateDefaults([{commands:[jump(balcony)]},{flags:4,threshold:0,commands:[jump(other)]}]);
  assert.equal(other.evaluation,'default');
  assert.equal(balcony.evaluation,'inactive');
  evaluateDefaults([{commands:[branch([0,5,0]),jump(other,1),{code:22010,indent:0},
    branch([1,3,0,0,0],1),jump(balcony,2),{code:22011,indent:1},{code:22011,indent:0}]}]);
  assert.equal(balcony.evaluation,'default');
  assert.equal(other.evaluation,'inactive');
  evaluateDefaults([{commands:[{code:10210,indent:0,args:[0,5,5,0]},
    {code:10220,indent:0,args:[0,3,3,0,0,-2]},branch([0,5,0]),
    branch([1,3,0,0,4],1),jump(other,2)]}]);
  assert.equal(other.evaluation,'default');
  evaluateDefaults([{commands:[jump(balcony)]},{flags:8,commands:[jump(other)]}]);
  assert.equal(balcony.evaluation,'unknown');
  assert.equal(other.evaluation,'unknown');
  evaluateDefaults([{commands:[branch([6,10001,0]),{code:22010,indent:0},
    {code:12310,indent:1},{code:22011,indent:0},jump(balcony)]}]);
  assert.deepEqual(balcony.directions,['up']);
  const cmd=(code,args=[],indent=0)=>({code,args,indent});
  const common=new Map([
    [1,[cmd(10210,[0,9,9,0]),cmd(12330,[0,2])]],
    [2,[cmd(10220,[0,8,8,0,0,2]),cmd(10220,[0,8,8,1,0,5])]],
    [3,[cmd(12330,[0,3])]]
  ]);
  const call=cmd(12330,[0,1]);
  const testPage={commands:[call,branch([0,9,0]),branch([1,8,0,7,0],1),jump(other,2)]};
  evaluateDefaults([testPage],{common});
  assert.equal(other.evaluation,'default');
  evaluateDefaults([{commands:[cmd(12330,[0,3]),jump(other)]}],{common});
  assert.equal(other.evaluation,'unknown');
  evaluateDefaults([{commands:[branch([0,9,0]),jump(other,1)]}],{common});
  assert.equal(other.evaluation,'inactive');
  evaluateDefaults([{commands:[jump(other),call,jump(balcony)]}],{common,empty:id=>id===3});
  assert.equal(other.evaluation,'inactive');
  assert.equal(balcony.evaluation,'default');
  const resolved={};
  evaluateDefaults([{commands:[cmd(12330,[1,7,1])]}],{
    local:new Map([[7,[{commands:[cmd(10810,[12,3,4])]}]]]),
    resolve:dest=>Object.assign(resolved,dest)
  });
  assert.equal(resolved.target,12);
  assert.equal(resolved.evaluation,'default');
  evaluateDefaults([{commands:[cmd(10220,[0,8,8,0,3,0,9]),branch([1,8,0,0,0]),jump(other,1)]}]);
  assert.equal(other.evaluation,'unknown');
  // A cosmetic move must not erase the approach to a directional transfer.
  const up={...balcony,trigger:0,tx:0},down={...balcony,trigger:0,tx:2};
  evaluateDefaults([{trigger:0,commands:[cmd(11330,[10001,8,0,1,37]),
    branch([6,10001,0]),jump(up,1),cmd(22011),branch([6,10001,2]),jump(down,1),cmd(22011)]}]);
  const directional={...source,links:[up,down]};
  connectRooms({1:directional,2:rooms[2]});
  assert.deepEqual(directional.doors[0].landings,{up:[0,0],down:[2,0]});
  down.directions=['up'];
  connectRooms({1:directional,2:rooms[2]});
  assert.equal(directional.doors.length,0);
  evaluateDefaults([{trigger:1,commands:[branch([8]),cmd(12310,[],1),cmd(22011),
    cmd(12210),cmd(10220,[0,1,1,1,0,1],1),branch([1,1,0,3,1],1),
    cmd(12220,[],2),cmd(22011,[],1),cmd(22210),branch([5,1,0]),jump(other,1)]}],{party:new Set([1])});
  assert.equal(other.evaluation,'default');
  console.log('Directional arrivals, conflicting directions, loops and startup party passed');
  console.log('Common events, local calls, recursion guards, arithmetic and handoffs passed');
  console.log('Page priority, switch and variable defaults, branches and facing passed');
  const records = new Map([[1,[2,3,2]],[2,[1,4,5]],[3,[4]],[4,[3,6]],[6,[]]]);
  const scan = depth=>planNetwork(1,depth,id=>{
    if (!records.has(id)) throw Error('Missing LMU');
    return {name:'map '+id,existing:id===2,links:records.get(id).map(target=>({target}))};
  });
  assert.deepEqual(scan(0).maps.map(m=>m.id),[1]);
  assert.deepEqual(scan(1).maps.map(m=>m.id),[1,2,3]);
  const plan=scan(2);
  assert.deepEqual(plan.maps.map(m=>m.level),[0,1,1,2,2]);
  assert.equal(plan.maps[4].error,'Missing LMU');
  assert.equal(plan.maps[1].existing,true);
  assert.equal(scan(100).maps.length,6);
  assert.throws(()=>scan(-1),/depth/);
  const event={...link,direct:false,trigger:0};
  rooms[1].links=[event,event];
  enableNetwork(rooms,scan(0));
  connectRooms(rooms);
  assert.equal(rooms[1].doors.length,0);
  enableNetwork(rooms,plan);
  connectRooms(rooms);
  assert.equal(rooms[1].doors.length,1);
  assert.equal(rooms[1].doors[0].targetGridX,2);
  assert.equal(rooms[1].doors[0].interact,true);
  rooms[1].links=[{...event,x:1,trigger:1}];
  connectRooms(rooms);
  assert.equal(rooms[1].doors[0].interact,true);
  assert.equal(rooms[1].collision[0][1],1);
  assert.equal(rooms[2].doors.length,0);
  for (const links of [[event,{...event,tx:0}],[{...event,trigger:3}],[{...event,tx:1}]]) {
    rooms[1].links=links;
    connectRooms(rooms);
    assert.equal(rooms[1].doors.length,0);
  }
  console.log('Connected import depth, cycles, missing maps, directed and ambiguous exits passed');
  const fallback = prepareFloor({width:2,height:1,collision:[[1,1]],spawn:null});
  assert.deepEqual(fallback.spawn,[1,0]);
  assert.deepEqual(fallback.collision,[[0,0]]);
  assert.throws(()=>prepareFloor(map,[1,0]),/open floor/);
  const scene = {width:320,height:15,panorama:'空',chipset:''};
  const png = join(dir,'render.png');
  await assert.rejects(renderMap(dir,'fixture.lmu',scene,png,1000),/missing panorama/);
  mkdirSync(join(dir,'Panorama'));
  await sharp({create:{width:32,height:32,channels:3,background:'#9966cc'}}).png()
    .toFile(join(dir,'Panorama','空.png'));
  assert.equal(await renderMap(dir,'fixture.lmu',scene,png,1000),'Panorama only');
  const output = await publishMap(png,dir,4);
  assert.equal(output.chunkSize,1024);
  const chunks = join(dir,output.image.slice('/imports/'.length,-4));
  const edge = await sharp(join(chunks,'4_0.png')).metadata();
  assert.equal(edge.width,1024);
  assert.equal(edge.height,240);
  assert.equal((await sharp(join(dir,output.image.slice('/imports/'.length))).metadata()).width,1024);
  console.log('Panorama fallback, open floor and large map chunks passed');
  console.log('Map reader, collision, spawn and transfers passed');
} finally {
  rmSync(dir,{recursive:true,force:true});
}
