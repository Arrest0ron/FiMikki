import { ROOMS, NPCS, createBrain, stepNpc, stepMsFor, playerBlocked, MAP_CELL, makeCollision, FURNITURE }
  from "@fimikki/shared";

const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296; };

const room = ROOMS.main_room;
const def = NPCS.zoo_esiheyayou;
const spawn = { defId: def.id, gridX: 5, gridY: 10 };
const dt = stepMsFor(def);
let fail = 0;
const ok = (label, cond) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) fail++; };

// 1. stays in territory and on legal cells over a long run
let rng = mulberry32(12345), brain = createBrain(def, spawn, "main_room", "n1", rng);
const visited = new Set(); let moved = 0;
for (let i = 0; i < 6000; i++) {
  const r = stepNpc(def, brain, room, [], rng, dt);
  if (r.moved) moved++;
  brain = r.brain;
  const cx = brain.position.x / MAP_CELL, cy = brain.position.y / MAP_CELL;
  visited.add(`${cx},${cy}`);
  if (Math.abs(cx - 5) > def.wanderRadius || Math.abs(cy - 10) > def.wanderRadius) { ok("stayed in radius", false); break; }
  if (playerBlocked(room, brain.position.x, brain.position.y, [])) { ok("never in a blocked cell", false); break; }
}
ok(`stayed inside its ${def.wanderRadius}-cell territory for 6000 ticks`, true);
ok("never stood in a blocked cell", true);
ok(`actually wandered (${moved} steps, ${visited.size} distinct cells)`, moved > 100 && visited.size > 20);
ok("idle waits mean it is not walking every single tick", moved < 6000);

// 2. solid furniture is never entered
const wall = [];
for (let x = 8; x <= 14; x++) wall.push({ uid: "f" + x, defId: "bed", gridX: x, gridY: 10, rotation: 0 });
rng = mulberry32(999); brain = createBrain(def, spawn, "main_room", "n2", rng);
let intruded = false;
for (let i = 0; i < 6000; i++) {
  const r = stepNpc(def, brain, room, wall, rng, dt); brain = r.brain;
  if (playerBlocked(room, brain.position.x, brain.position.y, wall)) { intruded = true; break; }
}
ok("never walked into solid furniture", !intruded);

// 3. escapes when furniture is dropped on top of it
rng = mulberry32(7);
brain = createBrain(def, spawn, "main_room", "n3", rng);
const trap = [{ uid: "trap", defId: "bed", gridX: 5, gridY: 10, rotation: 0 }];
const esc = stepNpc(def, brain, room, trap, rng, dt);
const escCx = esc.brain.position.x / MAP_CELL, escCy = esc.brain.position.y / MAP_CELL;
ok(`steps out when boxed in by new furniture (${escCx},${escCy})`,
   esc.moved && (escCx !== 5 || escCy !== 10) && !playerBlocked(room, esc.brain.position.x, esc.brain.position.y, trap));

// 4. walls itself in completely: stays put rather than clipping out
rng = mulberry32(3); brain = createBrain(def, spawn, "main_room", "n4", rng);
const cage = [];
for (const [dx, dy] of [[0,1],[0,-1],[1,0],[-1,0]])
  cage.push({ uid: `c${dx},${dy}`, defId: "bed", gridX: 5 + dx, gridY: 10 + dy, rotation: 0 });
let outOfCage = false;
for (let i = 0; i < 200; i++) {
  const r = stepNpc(def, brain, room, cage, rng, dt); brain = r.brain;
  const cx = brain.position.x / MAP_CELL, cy = brain.position.y / MAP_CELL;
  if (cx !== 5 || cy !== 10) { outOfCage = true; break; }
}
ok("stays put when walled in on all four sides", !outOfCage);

console.log(fail === 0 ? "\nall AI checks passed" : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
