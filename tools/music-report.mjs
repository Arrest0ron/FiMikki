import {existsSync,readFileSync,writeFileSync} from 'node:fs';
const rooms=Object.values(JSON.parse(readFileSync('client/public/imports/catalog.json','utf8')));
const incoming=new Map(),assets=new Set(),missing=new Set(),counts={};
function check(cue) {
  if (cue?.missing) missing.add(cue.name);
  if (!cue?.url) return;
  if (!existsSync('client/public'+cue.url)) throw Error('Missing audio '+cue.url);
  assets.add(cue.url);
}
for (const room of rooms) {
  check(room.music?.cue);
  for (const door of room.doors) {
    const route=room.music?.routes[door.id];
    check(route?.before);check(route?.cue);
    if (!route) continue;
    const dest=rooms.find(m=>m.id===door.targetRoomId);
    const cue=route.cue ?? dest?.music?.cue ?? route.before;
    if (room.id===door.targetRoomId || !cue?.url || !route.cue && dest?.music?.cue) continue;
    if (!incoming.has(door.targetRoomId)) incoming.set(door.targetRoomId,[]);
    incoming.get(door.targetRoomId).push(room.id+' '+door.id+' → '+cue.name);
  }
}
const csv=['Map,Status,Source,Default track,Volume,Pitch,Pan,Fade ms,Incoming music commands'];
for (const {id,music} of rooms) {
  const cue=music?.cue;
  const routes=incoming.get(id) ?? [];
  const status=cue?.url ? 'Default track' : routes.length ? 'Route only' :
    cue?.missing ? 'Missing asset' : cue?.name==='(OFF)' ? 'Silence' : 'Unresolved';
  counts[status]=(counts[status] ?? 0)+1;
  csv.push([id,status,music?.mode,cue?.name,cue?.volume,cue?.pitch,cue?.pan,cue?.fade,routes.join(' | ')]
    .map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(','));
}
console.log({rooms:rooms.length,assets:assets.size,missing:[...missing],counts});
if (process.argv[2]) writeFileSync(process.argv[2],'\uFEFF'+csv.join('\r\n'));
