import { MAP_CELL, PLAYER_SPEED, type Direction, type Furniture, type Position, type RoomDef } from './types.js';
import { canStep, playerBlocked } from './collision.js';

export interface NpcDef {
  id: string;
  name: string;
  /**
   * PNG basename under `public/sprites`, a 3x4 grid of 24x32 cells: three walk
   * frames for each of up, right, down and left, in that row order. Three frames
   * per facing matches the player's sheet, which is what lets one cycle cover one
   * tile at the same pace for both.
   */
  sheet: string;
  /**
   * How far from its home cell, in cells, the NPC may roam.
   *
   * Measured as a square (Chebyshev) rather than a circle so the territory reads
   * the same on both axes, which matters more for a character that turns a corner
   * mid-patrol than the extra diagonal cells would be worth.
   */
  wanderRadius: number;
  /**
   * Pixels per second.
   *
   * Derived from `PLAYER_SPEED` rather than authored as a number, so the tile rate
   * stays tied to the player's: a walk cycle is drawn over exactly one tile, so the
   * speed decides how long each frame is on screen, and a literal here drifts the
   * moment `PLAYER_SPEED` changes.
   *
   * Equal to the player on purpose. The sheet is 3 frames per facing like the
   * player's, so at a different tile rate the same three frames stretch or compress
   * and the NPC reads as a smoother, second-class character next to you. Walking at
   * your own pace with longer pauses between crossings is what makes it feel like
   * someone pottering about rather than a sprite on a loop.
   */
  speed: number;
  /**
   * How long it stands still between walks, in ms, as an inclusive range.
   *
   * A range rather than a fixed pause so several NPCs do not fall into lockstep
   * and all move on the same tick, which reads as scripted.
   *
   * The pause starts when it arrives, not when it sets off, so this is the time it
   * spends visibly standing still after a walk. Long on purpose: the NPC now crosses
   * a tile as fast as you do, so a short pause had it patrolling without ever
   * resting, which read as a loop rather than a walk.
   */
  idleMs: [number, number];
  /**
   * The beat between two tiles of the same walk, in ms, as an inclusive range.
   *
   * Separate from `idleMs` because the two pauses mean different things. This one
   * happens partway across a room, where the character is still headed somewhere;
   * `idleMs` is the rest after it arrives. Without a beat here an NPC covers six
   * tiles in one unbroken stride, and at the player's own tile rate that reads as
   * sliding rather than walking. Kept short so it still gets places.
   */
  stepPauseMs: [number, number];
}

export const NPCS: Record<string, NpcDef> = {
  zoo_esiheyayou: {
    id: 'zoo_esiheyayou',
    name: 'Eshiheyaou',
    sheet: 'zoo_esiheyayou',
    // A 5x5 patch of floor with the spawn cell in the middle: radius 2, since the
    // leash is measured per axis from home, so it spans home.x-2 .. home.x+2. Kept
    // deliberately small -- the NPC potters around one spot rather than patrolling
    // the room, which is what stops it drifting out of sight or into a doorway, and
    // an 80x80px area is about the size of the furniture it walks between.
    wanderRadius: 2,
    speed: PLAYER_SPEED,
    // Paused for 1.8-6.4s after arriving, so it visibly rests between walks
    // instead of pacing continuously past you at your own speed.
    idleMs: [1800, 6400],
    // A short beat after every single tile mid-walk: one step, one pause, one step.
    // Long enough to read as a deliberate pace, short enough that crossing a room
    // still takes a few seconds rather than half a minute.
    stepPauseMs: [300, 900],
  },
};

/**
 * The server's private view of one NPC.
 *
 * Deliberately not an `Npc`: the wire shape carries the leash centre as `home`,
 * which here is `homeCx`/`homeCy`, and keeping both in one object means two sources
 * of truth for the same cell that could drift apart. `publicNpc` builds the client
 * shape field by field instead, which is also what guarantees nothing private leaks.
 *
 * The target it is walking toward is never sent: knowing where an NPC is headed
 * would make its movement predictable, which is the opposite of what wandering is
 * for.
 */
export interface NpcBrain {
  id: string;
  defId: string;
  roomId: string;
  position: Position;
  direction: Direction;
  moving: boolean;
  /** The cell it was placed on, which its territory is measured from. */
  homeCx: number;
  homeCy: number;
  /** The cell it is walking toward, or null while it is standing still. */
  targetCx: number | null;
  targetCy: number | null;
  /** Ms left in the current pause: the rest after arriving, or a mid-walk beat. */
  waitMs: number;
  /** Time accumulated toward the next tile step, paced to match the tween. */
  stepAccumMs: number;
}

/** A source of 0..1 randomness, injected so the AI can be tested deterministically. */
export type Rng = () => number;

export function createBrain(
  def: NpcDef,
  spawn: { defId: string; gridX: number; gridY: number },
  roomId: string,
  id: string,
  rng: Rng
): NpcBrain {
  return {
    id,
    defId: spawn.defId,
    roomId,
    position: { x: spawn.gridX * MAP_CELL, y: spawn.gridY * MAP_CELL },
    direction: 'down',
    moving: false,
    homeCx: spawn.gridX,
    homeCy: spawn.gridY,
    targetCx: null,
    targetCy: null,
    waitMs: def.idleMs[0] + rng() * (def.idleMs[1] - def.idleMs[0]),
    stepAccumMs: 0,
  };
}

function randomInt(rng: Rng, span: number): number {
  return Math.floor(rng() * span);
}

/** True when the cell is inside the territory and not something solid is standing on. */
function reachable(
  def: NpcDef,
  brain: NpcBrain,
  room: RoomDef,
  furniture: Iterable<Furniture>,
  cx: number,
  cy: number
): boolean {
  if (Math.abs(cx - brain.homeCx) > def.wanderRadius) return false;
  if (Math.abs(cy - brain.homeCy) > def.wanderRadius) return false;
  return !playerBlocked(room, cx * MAP_CELL, cy * MAP_CELL, furniture);
}

/**
 * Picks somewhere to walk to, or null when the territory has nowhere to go.
 *
 * Retries a bounded number of times rather than scanning every cell, so a
 * thoroughly walled-in NPC costs the same as an open one. Falling back to null
 * means it stands still, which is the right answer for a spot with no room.
 */
function pickTarget(
  def: NpcDef,
  brain: NpcBrain,
  room: RoomDef,
  furniture: Iterable<Furniture>,
  rng: Rng
): { cx: number; cy: number } | null {
  const span = def.wanderRadius * 2 + 1;
  for (let attempt = 0; attempt < 12; attempt++) {
    const cx = brain.homeCx - def.wanderRadius + randomInt(rng, span);
    const cy = brain.homeCy - def.wanderRadius + randomInt(rng, span);
    if (cx === brain.homeCx && cy === brain.homeCy) continue;
    if (reachable(def, brain, room, furniture, cx, cy)) return { cx, cy };
  }
  return null;
}

const STEP: Record<Direction, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

function facingFor(dx: number, dy: number): Direction {
  if (dy < 0) return 'up';
  if (dy > 0) return 'down';
  return dx < 0 ? 'left' : 'right';
}

/** Every direction the NPC could step to from its cell, in a fixed order. */
const ESCAPES: Direction[] = ['down', 'up', 'left', 'right'];

/**
 * Advances one NPC by at most a single cell and reports whether it moved.
 *
 * The rules it has to satisfy, in the order they are applied:
 *
 *  - It never leaves its territory, even if a step would otherwise be legal.
 *  - It never enters a cell blocked by map collision, a painted tile, or solid
 *    furniture, re-checking every step rather than trusting the target it picked.
 *    Furniture can appear under it at any moment, since any player can place a
 *    piece wherever they are standing.
 *  - If it is standing somewhere that just became solid, it steps out rather than
 *    waiting politely inside someone's new bookshelf.
 *
 * `rng` is a parameter so a test can drive it through a fixed sequence; a wander
 * that cannot be reproduced cannot be asserted on.
 */
export function stepNpc(
  def: NpcDef,
  brain: NpcBrain,
  room: RoomDef,
  furniture: Iterable<Furniture>,
  rng: Rng,
  deltaMs: number
): { brain: NpcBrain; moved: boolean } {
  const cx = Math.floor(brain.position.x / MAP_CELL);
  const cy = Math.floor(brain.position.y / MAP_CELL);

  const stepMs = stepMsFor(def);
  const accum = Math.min(brain.stepAccumMs + deltaMs, stepMs);

  // Standing in something solid: get out first, whatever else is true. This runs
  // before the wait timer so an NPC boxed in by fresh furniture does not sit in
  // it for the rest of its idle pause.
  if (playerBlocked(room, cx * MAP_CELL, cy * MAP_CELL, furniture)) {
    for (const dir of ESCAPES) {
      const { dx, dy } = STEP[dir];
      const nx = cx + dx;
      const ny = cy + dy;
      if (reachable(def, brain, room, furniture, nx, ny)) {
        return {
          brain: {
            ...brain,
            position: { x: nx * MAP_CELL, y: ny * MAP_CELL },
            direction: dir,
            moving: true,
            targetCx: null,
            targetCy: null,
            waitMs: 0,
            stepAccumMs: 0,
          },
          moved: true,
        };
      }
    }
    // Solid on every side. Staying put is the only legal option; the escape check
    // above will keep retrying every tick, so it walks free once a gap appears.
    return { brain: { ...brain, moving: false, stepAccumMs: accum }, moved: false };
  }

  // Resting, whether it is the long pause after arriving or the short beat between
  // two tiles of the same walk. Both are the same field, so the check has to sit
  // above the target handling: nesting it inside the "no target" branch would let a
  // paused mid-walk NPC step again on the very next tick, because a brain with a
  // destination never reaches that branch.
  const wait = brain.waitMs - deltaMs;
  if (wait > 0) {
    return { brain: { ...brain, waitMs: wait, moving: false, stepAccumMs: accum }, moved: false };
  }

  if (brain.targetCx === null || brain.targetCy === null) {
    const target = pickTarget(def, brain, room, furniture, rng);
    if (!target) {
      return { brain: { ...brain, moving: false, waitMs: 800, stepAccumMs: accum }, moved: false };
    }
    return {
      brain: { ...brain, targetCx: target.cx, targetCy: target.cy, moving: true, stepAccumMs: 0 },
      moved: false,
    };
  }

  // Walk one cell toward the target. Only real directions are candidates: with
  // `dx` and `dy` both zero the NPC is already standing on its target, which is
  // the end of the walk rather than a step.
  const dx = Math.sign(brain.targetCx - cx);
  const dy = Math.sign(brain.targetCy - cy);
  if (dx === 0 && dy === 0) {
    return {
      brain: { ...brain, targetCx: null, targetCy: null, moving: false, waitMs: 0, stepAccumMs: 0 },
      moved: false,
    };
  }

  // Don't step until enough time has passed for one tile. The server ticks at a
  // small interval, and the client tweens over `stepMsFor(def)`; pacing keeps them
  // in step instead of the sprite forever lagging or sliding.
  if (accum < stepMs) {
    return { brain: { ...brain, stepAccumMs: accum }, moved: false };
  }

  // The longer axis goes first, which keeps the path to an arbitrary cell short
  // instead of staircasing across the room.
  const order: Direction[] = [];
  if (dx !== 0) order.push(facingFor(dx, 0));
  if (dy !== 0) order.push(facingFor(0, dy));
  if (Math.abs(brain.targetCx - cx) < Math.abs(brain.targetCy - cy)) order.reverse();

  for (const dir of order) {
    const { dx: sx, dy: sy } = STEP[dir];
    const nx = cx + sx;
    const ny = cy + sy;
    if (!canStep(room,cx,cy,nx,ny) || !reachable(def, brain, room, furniture, nx, ny)) continue;

    const arrived = nx === brain.targetCx && ny === brain.targetCy;
    // One tile at a time: a step that lands short of the target keeps the target
    // and starts the short beat, so the next step resumes the same walk rather than
    // picking a new destination. Only arriving clears the target and starts the
    // long rest.
    const pause = arrived ? def.idleMs : def.stepPauseMs;
    return {
      brain: {
        ...brain,
        position: { x: nx * MAP_CELL, y: ny * MAP_CELL },
        direction: dir,
        moving: true,
        targetCx: arrived ? null : brain.targetCx,
        targetCy: arrived ? null : brain.targetCy,
        waitMs: pause[0] + rng() * (pause[1] - pause[0]),
        stepAccumMs: arrived ? 0 : accum - stepMs,
      },
      moved: true,
    };
  }

  // The way is blocked: this happens legitimately, when a player drops furniture
  // across the path. Abandon the target rather than grinding against it, and wait
  // a moment so a piece being shuffled around does not restart the walk instantly.
  return {
    brain: { ...brain, targetCx: null, targetCy: null, moving: false, waitMs: 700, stepAccumMs: 0 },
    moved: false,
  };
}

/** How long one cell takes this NPC, in ms. */
export function stepMsFor(def: NpcDef): number {
  return MAP_CELL / def.speed * 1000;
}