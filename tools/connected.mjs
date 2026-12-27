// Visit each static destination once, at its shortest directed distance.
// Read events only during planning. Rendering happens after the builder reviews the scope.
export function planNetwork(start,depth,read) {
  if (!Number.isSafeInteger(start) || start<1 || !Number.isSafeInteger(depth) || depth<0)
    throw Error('Choose a starting map and a non-negative whole depth');
  const queue=[{id:start,level:0}];
  const seen=new Set([start]);
  const maps=[];
  const edges=new Map();
  for (const {id,level} of queue) {
    try {
      const {name,links,existing}=read(id);
      const targets=new Set();
      for (const link of links) {
        const {target,x,y,tx,ty}=link;
        if (!Number.isSafeInteger(target) || target<1) continue;
        targets.add(target);
        edges.set([id,x,y,target,tx,ty].join(','),target);
        if (level>=depth || seen.has(target)) continue;
        seen.add(target);
        queue.push({id:target,level:level+1});
      }
      maps.push({id,level,name,existing,targets:[...targets]});
    } catch (error) {
      maps.push({id,level,error:error.message,targets:[]});
    }
  }
  const transfers=[...edges.values()].filter(target=>seen.has(target)).length;
  return {start,depth,maps,transfers};
}

// Remember which destination pairs a builder opted to connect. A later single
// import must neither lose those links nor opt a new room into the batch.
export function enableNetwork(rooms,plan) {
  const members=new Set(plan.maps.filter(m=>rooms[m.id]).map(m=>m.id));
  for (const id of members) {
    const room=rooms[id];
    const enabled=new Set(room.networkTargets ?? []);
    for (const {target} of room.links) if (members.has(target)) enabled.add(target);
    room.networkTargets=[...enabled];
  }
}
