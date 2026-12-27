// Run after npm run build. Read saved layouts and the published map catalog.
import {writeFileSync} from 'node:fs';
import {doorLanding,ROOMS,MAP_CELL,canStep,playerBlocked,doorAtCell} from '@fimikki/shared';
import {loadImports} from '../server/dist/imports.js';
import {loadAll,DATA_DIR} from '../server/dist/persistence.js';
import {WorldGraph} from '../server/dist/world.js';

const maps=loadImports();
const layouts=loadAll([...maps.keys()]);
for (const [id,layout] of layouts) ROOMS[id].collision=layout.collision;
const open=(id,x,y)=>!!ROOMS[id] && !playerBlocked(ROOMS[id],x*MAP_CELL,y*MAP_CELL,layouts.get(id)?.furniture);
const world=new WorldGraph(DATA_DIR,maps,open);
const rooms=[...maps.keys()].filter(id=>!world.removed(id)).map(id=>ROOMS[id]);
const start=ROOMS['lmu_'+Number(process.argv[2] ?? 2)];
if (!rooms.includes(start) || !open(start.id,start.spawnX,start.spawnY)) throw Error('Start unavailable or blocked');
const edges=rooms.flatMap(m=>m.doors.filter(d=>d.targetRoomId!==m.id).map(d=>[m.id,d.targetRoomId]));
const reachable=new Set([start.id]);
for (const id of reachable) for (const door of ROOMS[id].doors) reachable.add(door.targetRoomId);

const visited=new Map(),used=new Set(),blocked=new Set();
const arrivals=[[start,start.spawnX,start.spawnY]];
const steps=[[0,-1,'up'],[1,0,'right'],[0,1,'down'],[-1,0,'left']];
const reached=new Set();
function activate(d,dir) {
  const point=doorLanding(d,dir);
  if (!point) return false;
  if (!open(d.targetRoomId,...point)) {
    blocked.add(d);
    return false;
  }
  used.add(d);
  const key=[d.targetRoomId,...point].join(',');
  if (!reached.has(key)) {
    reached.add(key);
    arrivals.push([ROOMS[d.targetRoomId],...point]);
  }
  return true;
}
for (const [room,x,y] of arrivals) {
  const {id,width,height}=room;
  if (!visited.has(id)) visited.set(id,new Uint8Array(width*height));
  const floor=visited.get(id);
  if (floor[y*width+x]) continue;
  const queue=[y*width+x];
  floor[queue[0]]=1;
  for (const cell of queue) {
    const cx=cell%width,cy=Math.floor(cell/width);
    const here=doorAtCell(room,cx,cy);
    if (here?.interact && !here.directions) activate(here);
    for (const [dx,dy,dir] of steps) {
      const nx=cx+dx,ny=cy+dy;
      const d=doorAtCell(room,nx,ny);
      const permitted=d && (!d.directions || d.directions.includes(dir));
      if (permitted && d.interact) activate(d,dir);
      if (!canStep(room,cx,cy,nx,ny) || !open(id,nx,ny)) continue;
      // Entering a touch door consumes the step. Landing on a door via
      // teleport does not trigger it again until the player steps back in.
      if (permitted && !d.interact && activate(d,dir)) continue;
      const next=ny*width+nx;
      if (!floor[next]) {
        floor[next]=1;
        queue.push(next);
      }
    }
  }
}
console.log({rooms:rooms.length,doors:edges.length,pairs:new Set(edges.map(e=>e.join())).size,
  connected:new Set(edges.flat()).size,graph:reachable.size,onFoot:visited.size,blockedArrivals:blocked.size});
console.log([...visited.keys()].join(' '));
if (process.argv[3]) {
  const rows=['Map,Incoming doors,Outgoing doors,Graph reachable,On foot,Usable destinations,Unreachable exits,Blocked arrivals,Recorded transfers with blocked targets (including inactive)'];
  for (const {id,doors} of rooms) {
    const out=doors.filter(d=>d.targetRoomId!==id);
    const names=ds=>ds.map(d=>d.gridX+':'+d.gridY+'>'+d.targetRoomId).join(' ');
    rows.push([id,edges.filter(([,to])=>to===id).length,out.length,reachable.has(id),visited.has(id),
      names(out.filter(d=>used.has(d))),names(out.filter(d=>!used.has(d)&&!blocked.has(d))),
      names(out.filter(d=>(d.landings ? Object.values(d.landings) : [[d.targetGridX,d.targetGridY]]).some(p=>!open(d.targetRoomId,...p)))),
      [...new Set(maps.get(id).transfers.filter(l=>maps.has('lmu_'+l.target) && !open('lmu_'+l.target,l.tx,l.ty))
        .map(l=>l.x+':'+l.y+'>'+l.target+'@'+l.tx+':'+l.ty))].join(' ')].join(','));
  }
  writeFileSync(process.argv[3],rows.join('\r\n'));
}
