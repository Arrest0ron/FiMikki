import { canStep, MAP_CELL, STEP_DURATION_MS, playerBlocked, type ClientMessage,
  type Player, type RoomDef, type Furniture } from '@fimikki/shared';

const offsets = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const nextStep = new WeakMap<Player, number>();

// Allow two steps to arrive together after network jitter. An early step still
// consumes its full time budget, so repeated bursts cannot increase walk speed.
export function acceptStep(player: Player, move: Extract<ClientMessage, { type: 'move' }>,
  room: RoomDef, furniture: Furniture[], now = performance.now()): boolean {
  const [dx, dy] = offsets[move.direction];
  if (move.x !== player.position.x + dx * MAP_CELL ||
      move.y !== player.position.y + dy * MAP_CELL ||
      !canStep(room,player.position.x/MAP_CELL,player.position.y/MAP_CELL,move.x/MAP_CELL,move.y/MAP_CELL) ||
      playerBlocked(room, move.x, move.y, furniture)) return false;
  const due = nextStep.get(player) ?? now;
  if (due - now > STEP_DURATION_MS) return false;
  nextStep.set(player, Math.max(due, now) + STEP_DURATION_MS);
  return true;
}
