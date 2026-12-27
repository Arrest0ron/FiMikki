/**
 * Unit tests for the NPC wander AI.
 *
 * Separate from `smoke.mjs` on purpose. Smoke drives a real server over a
 * WebSocket, which is the only way to test that NPCs appear in `room_state` and
 * that `npc_moved` reaches a client -- but it takes ~33s and it can only observe
 * the NPCs as a client would, which is far too coarse to assert that an NPC never
 * steps through a wall or leaves its territory.
 *
 * The AI takes its randomness as a parameter, so these run against a seeded
 * generator and are fully reproducible. Every assertion here is a guarantee the
 * AI has to keep no matter how the dice fall, which is exactly the kind of thing
 * that is impossible to check from the outside.
 *
 * Run with: node server/npc-ai.test.mjs
 */

import {
  ROOMS,
  NPCS,
  createBrain,
  stepNpc,
  stepMsFor,
  playerBlocked,
  MAP_CELL,
} from '@fimikki/shared';

let failures = 0;

function step(label, condition, detail = '') {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`);
  if (!condition) failures++;
}

/**
 * mulberry32: a small seeded PRNG.
 *
 * `Math.random` cannot be asserted against because it cannot be replayed, and a
 * wander that cannot be replayed cannot be tested.
 */
function seeded(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const room = ROOMS.main_room;
const def = NPCS.zoo_esiheyayou;
const spawn = { defId: def.id, gridX: 5, gridY: 10 };
const dt = stepMsFor(def);

const cellOf = (brain) => ({
  cx: brain.position.x / MAP_CELL,
  cy: brain.position.y / MAP_CELL,
});

/** A run of the AI, returning the final brain plus what was observed on the way. */
function run(ticks, { furniture = [], seed = 1, start = spawn } = {}) {
  const rng = seeded(seed);
  let brain = createBrain(def, start, 'main_room', 'n', rng);
  const cells = new Set();
  let steps = 0;
  let escapedBounds = false;
  let enteredSolid = false;
  for (let i = 0; i < ticks; i++) {
    const result = stepNpc(def, brain, room, furniture, rng, dt);
    brain = result.brain;
    if (result.moved) steps++;
    const { cx, cy } = cellOf(brain);
    cells.add(`${cx},${cy}`);
    if (Math.abs(cx - start.gridX) > def.wanderRadius) escapedBounds = true;
    if (Math.abs(cy - start.gridY) > def.wanderRadius) escapedBounds = true;
    if (playerBlocked(room, brain.position.x, brain.position.y, furniture)) enteredSolid = true;
  }
  return { brain, cells, steps, escapedBounds, enteredSolid };
}

// The territory guarantee, checked over a long run rather than a single tick,
// because the interesting failures need the AI to have wandered somewhere first.
const long = run(6000, { seed: 12345 });
step('never leaves its wander radius, over 6000 ticks', !long.escapedBounds);
step('never stands in a blocked cell', !long.enteredSolid);
step(
  'actually wanders rather than sitting still',
  long.steps > 100 && long.cells.size > 20,
  `${long.steps} steps across ${long.cells.size} cells`
);
step('idles between walks instead of moving every tick', long.steps < 6000);

// Furniture is checked across several seeds, since one lucky run proves nothing
// about a random walk.
let walkedIntoFurniture = false;
for (const seed of [999, 2, 31, 7777, 424242]) {
  const blocked = [];
  for (let x = 8; x <= 14; x++) blocked.push({ uid: `f${x}`, defId: 'bed', gridX: x, gridY: 10, rotation: 0 });
  if (run(4000, { furniture: blocked, seed }).enteredSolid) walkedIntoFurniture = true;
}
step('never walks into solid furniture, over 5 seeds', !walkedIntoFurniture);

// Dropping a piece on top of an NPC is a normal thing a player can do, and the
// NPC has to get out rather than stand inside someone's new bed.
{
  const rng = seeded(7);
  const brain = createBrain(def, spawn, 'main_room', 'n', rng);
  const trap = [{ uid: 'trap', defId: 'bed', gridX: 5, gridY: 10, rotation: 0 }];
  const result = stepNpc(def, brain, room, trap, rng, dt);
  const { cx, cy } = cellOf(result.brain);
  step(
    'steps out when furniture appears on its own cell',
    result.moved && (cx !== spawn.gridX || cy !== spawn.gridY) && result.brain.moving,
    `moved to ${cx},${cy}`
  );
  step(
    'the escape lands somewhere legal',
    !playerBlocked(room, result.brain.position.x, result.brain.position.y, trap)
  );
}

// Walled in and then freed, using painted tiles rather than furniture.
//
// Tiles are used for this because they are the only wall that can be made exactly
// one cell thick: every solid furniture piece is at least 2 cells wide, so a cage
// built from them overlaps into a blob where freeing one piece exposes no
// neighbour to step into, which tests nothing. A private copy of the room is used
// because the collision grid is mutable and `ROOMS` is shared module state.
{
  const walled = { ...room, collision: room.collision.map((row) => row.slice()) };
  const block = (cx, cy) => {
    walled.collision[cy][cx] = 1;
  };
  const neighbours = [[0, 1], [0, -1], [1, 0], [-1, 0]];
  for (const [dx, dy] of neighbours) block(spawn.gridX + dx, spawn.gridY + dy);

  const rng = seeded(3);
  let brain = createBrain(def, spawn, 'main_room', 'n', rng);
  let escaped = false;
  for (let i = 0; i < 200; i++) {
    brain = stepNpc(def, brain, walled, [], rng, dt).brain;
    const { cx, cy } = cellOf(brain);
    if (cx !== spawn.gridX || cy !== spawn.gridY) escaped = true;
  }
  step('cannot walk through a painted wall', !escaped);

  // Open one side and confirm it eventually leaves, rather than having given up.
  walled.collision[spawn.gridY][spawn.gridX + 1] = 0;
  let freed = false;
  for (let i = 0; i < 40 && !freed; i++) {
    brain = stepNpc(def, brain, walled, [], rng, dt).brain;
    const { cx, cy } = cellOf(brain);
    freed = cx !== spawn.gridX || cy !== spawn.gridY;
  }
  const after = cellOf(brain);
  step('walks out once a tile is cleared', freed, `now at ${after.cx},${after.cy}`);
}

// The territory boundary, at the edge rather than in the middle.
//
// The radius is enforced twice over: `pickTarget` only ever picks a target inside it,
// which covers ordinary walking, and `reachable` re-checks it, which is what stops
// the escape path stepping *out* of the territory. The second check only does
// anything for an NPC standing exactly on the edge when furniture lands on it, so a
// test that spawns the NPC in the middle of its territory cannot tell whether it is
// there or not -- which is precisely why this case is written the way it is.
{
  const edgeX = spawn.gridX + def.wanderRadius;
  const edge = { defId: def.id, gridX: edgeX, gridY: spawn.gridY };

  // `createBrain` derives the territory centre from the cell it is given, so passing
  // the edge cell here would move the territory rather than walk to its edge. The
  // scenario being tested is an NPC that wandered out to the edge of its own
  // territory and then had furniture dropped on it, so the brain is created at the
  // real spawn and its position is then moved to the edge.
  const rng = seeded(11);
  const brain = {
    ...createBrain(def, spawn, 'main_room', 'n', rng),
    cx: edgeX,
    cy: spawn.gridY,
  };

  // Tiles rather than furniture, because the trap has to be exact: every neighbour
  // inside the territory is walled off and the only way out is off the territory.
  // A furniture piece is at least 2 cells wide and cannot draw that shape.
  const pinned = { ...room, collision: room.collision.map((row) => row.slice()) };
  const block = (cx, cy) => {
    pinned.collision[cy][cx] = 1;
  };
  block(edgeX, spawn.gridY);
  block(edgeX, spawn.gridY - 1);
  block(edgeX, spawn.gridY + 1);
  block(edgeX - 1, spawn.gridY);
  // (edgeX + 1) is deliberately left open: it is the only free neighbour and it is
  // one cell outside the territory.

  const result = stepNpc(def, brain, pinned, [], rng, dt);
  const { cx, cy } = cellOf(result.brain);
  step(
    'escaping from the edge of its territory does not step outside it',
    Math.abs(cx - spawn.gridX) <= def.wanderRadius
      && Math.abs(cy - spawn.gridY) <= def.wanderRadius,
    `edge ${edgeX},${spawn.gridY} -> ${cx},${cy}`
  );
  step(
    'with nowhere legal to go it stays put rather than leaving its territory',
    !result.moved && result.brain.cx === brain.cx && result.brain.cy === brain.cy
  );
}

// One tile at a time.
//
// The complaint that prompted this: an NPC crossed six tiles in one unbroken stride
// and only then stopped, which at the player's own tile rate reads as sliding. So a
// step that does not arrive has to insert the short beat, and the target has to
// survive it -- otherwise the next tick would pick a fresh destination and the NPC
// would wander in place without ever finishing a crossing.
{
  const rng = seeded(21);
  let brain = createBrain(def, spawn, 'main_room', 'n', rng);

  // Run until it has taken a step that lands short of where it was heading.
  let midWalk = null;
  for (let i = 0; i < 400 && !midWalk; i++) {
    const before = brain;
    const result = stepNpc(def, brain, room, [], rng, dt);
    if (result.moved && result.brain.targetCx !== null) midWalk = { before, after: result.brain };
    brain = result.brain;
  }

  step('takes a step short of its target rather than only walking whole routes', !!midWalk);
  if (midWalk) {
    const { cx, cy } = cellOf(midWalk.after);
    const before = cellOf(midWalk.before);
    step(
      'that step moves exactly one cell',
      Math.abs(cx - before.cx) + Math.abs(cy - before.cy) === 1,
      `${before.cx},${before.cy} -> ${cx},${cy}`
    );
    step(
      'it pauses partway instead of taking the next tile immediately',
      midWalk.after.waitMs >= def.stepPauseMs[0] && midWalk.after.waitMs <= def.stepPauseMs[1],
      `waitMs ${Math.round(midWalk.after.waitMs)}ms, want ${def.stepPauseMs[0]}-${def.stepPauseMs[1]}`
    );

    // The beat has to actually hold the NPC still for its duration, otherwise the
    // target surviving means nothing: it would step again on the very next tick.
    // It steps on the tick the remaining wait runs out, so a tick stands still
    // while `waitMs` is still longer than the tick itself.
    let paused = midWalk.after;
    let ticksStood = 0;
    let movedEarly = false;
    while (paused.waitMs > dt && ticksStood < 40) {
      const result = stepNpc(def, paused, room, [], rng, dt);
      if (result.moved) {
        movedEarly = true;
        break;
      }
      paused = result.brain;
      ticksStood++;
    }
    step(
      `stands still for its whole ${Math.round(midWalk.after.waitMs)}ms beat`,
      !movedEarly && ticksStood >= 1,
      `stood for ${ticksStood} tick(s)`
    );
    step(
      'keeps the same destination across the beat',
      paused.targetCx === midWalk.after.targetCx && paused.targetCy === midWalk.after.targetCy,
      `target ${paused.targetCx},${paused.targetCy}`
    );
    step(
      'resumes the walk on the tick the beat runs out',
      stepNpc(def, paused, room, [], rng, dt).moved
    );
  }

  // And the long rest is still reserved for arriving, not spent between tiles.
  step(
    'the two pauses are distinct, so arriving rests longer than a mid-walk beat',
    def.idleMs[0] > def.stepPauseMs[1],
    `step ${def.stepPauseMs[0]}-${def.stepPauseMs[1]}ms vs idle ${def.idleMs[0]}-${def.idleMs[1]}ms`
  );
}

console.log(failures === 0 ? '\nall NPC AI checks passed' : `\n${failures} FAILED`);
process.exit(failures ? 1 : 0);