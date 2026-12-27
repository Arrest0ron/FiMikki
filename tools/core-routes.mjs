import {canStep,doorLanding,doorAtCell} from '@fimikki/shared';
const moves=[[0,-1,'up'],[1,0,'right'],[0,1,'down'],[-1,0,'left']];
export function route(room,start,door,only) {
  const queue=[[...start,[]]], seen=new Set([start.join()]);
  for(const [x,y,path] of queue) for(const [dx,dy,dir] of moves){
    const u=x+dx,v=y+dy,step=[u,v,dir];
    if(u===door.gridX && v===door.gridY && (!only||only===dir)){
      const landing=doorLanding(door,dir);
      if(landing && (door.interact||canStep(room,x,y,u,v)))
        return {walk:door.interact?path:[...path,step],dir,landing,door:door.id,room:room.id,to:door.targetRoomId};
    }
    const key=[u,v].join();
    if(seen.has(key)||!canStep(room,x,y,u,v))continue;
    const d=doorAtCell(room,u,v);
    if(d&&!d.interact&&doorLanding(d,dir))continue;
    seen.add(key);
    queue.push([u,v,[...path,step]]);
  }
}
export function audit(c) {
  const cases=[];
  for(const id of [2,4,5,10]){
    const room=c[id],start=({2:[10,7],4:[9,5],5:[9,12],10:[3,4]})[id];
    for(const door of room.doors){
      const dest=c[door.targetRoomId.slice(4)];
      for(const dir of door.landings?Object.keys(door.landings):[undefined]){
        const out=route(room,start,door,dir);
        const back=out && dest.doors.filter(d=>d.targetRoomId===room.id)
          .map(d=>route(dest,out.landing,d)).filter(Boolean).sort((a,b)=>a.walk.length-b.walk.length)[0];
        cases.push({id,start,door,out,back});
      }
    }
  }
  return cases;
}
