import {
  FURNITURE, NPCS, ROOMS, MAP_CELL, cellBlocked, furnitureCellSolid,
  furnitureGridWidth, furnitureGridHeight, playerBlocked, playerCellAt,
  rectBlocked, type RoomDef, type FurnitureDef,
  type Furniture, type Player, type NpcBrain,
} from '@fimikki/shared';

/**
 * How many NPCs one room may hold.
 *
 * Every NPC in the world is stepped on the same tick, so the count is the server's
 * per-frame cost and it is set by the client, which means it needs a ceiling. Eight
 * is well past the point of a room looking crowded.
 */
const MAX_NPCS_PER_ROOM = 8;

/**
 * Whether a player can stand next to the piece and use it.
 *
 * The ring of cells touching the footprint, not the footprint itself: a wall switch is
 * mounted *on* a blocked cell, so the cell it occupies can never be the one the player
 * stands in.
 *
 * The ring includes the diagonals on purpose. It is deliberately the same box the
 * `interact` reach test uses -- one cell of margin on every side -- so "can this piece
 * be placed" and "can anybody use it" cannot answer differently. Checking only the four
 * orthogonal sides would refuse a switch that a player could in fact reach from the
 * corner, which is the worse of the two mistakes: a refusal the player cannot explain.
 */
function hasWalkableNeighbour(
  room: RoomDef,
  def: FurnitureDef,
  gridX: number,
  gridY: number,
  cols: number,
  rows: number
): boolean {
  for (let cy = gridY - 1; cy <= gridY + def.height; cy++) {
    for (let cx = gridX - 1; cx <= gridX + def.width; cx++) {
      const inside = cx >= gridX && cx < gridX + def.width
        && cy >= gridY && cy < gridY + def.height;
      if (inside) continue;
      // Off the edge of the map is not floor. `cellBlocked` treats it as blocked
      // anyway, but being explicit keeps the rule readable.
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      if (!cellBlocked(room, cx, cy)) return true;
    }
  }
  return false;
}

export function canPlaceFurniture(players: Iterable<Player>, furniture: Furniture[], roomId: string, defId: string, gridX: number, gridY: number): boolean {
  if (!Number.isInteger(gridX) || !Number.isInteger(gridY) ||
      typeof defId !== 'string' || !Object.prototype.hasOwnProperty.call(FURNITURE, defId)) return false;
  const def = FURNITURE[defId];
  if (!def) return false;

  const room = ROOMS[roomId];
  if (!room) return false;

  const cols = furnitureGridWidth(room);
  const rows = furnitureGridHeight(room);
  if (gridX < 0 || gridY < 0 || gridX + def.width > cols || gridY + def.height > rows) return false;

  // Wall pieces go on walls, so a blocked cell is where they belong rather than an
  // obstacle. Refusing it forced a light switch onto open floor, where it read as
  // something dropped on the ground and could still be walked through -- it is
  // non-solid, so a piece on a wall tile blocks nobody and cannot trap the player.
  //
  // The one thing still required is somewhere to stand and use it from, so a switch
  // walled in on all four sides is refused rather than placed where nothing can
  // reach it.
  if (def.wall) {
    if (!hasWalkableNeighbour(room, def, gridX, gridY, cols, rows)) return false;
  } else if (rectBlocked(room, gridX * MAP_CELL, gridY * MAP_CELL, def.width * MAP_CELL, def.height * MAP_CELL)) {
    return false;
  }

  // Solid cells of the piece may not be dropped on top of an occupied cell,
  // which would otherwise trap the player inside it. Uses per-cell solidity so a
  // partly-open piece like the drying rack can still cover a walkable cell.
  if (def.solid && !def.floor && !def.wall) {
    const blocksCell = (cx: number, cy: number) =>
      cx >= gridX && cx < gridX + def.width && cy >= gridY && cy < gridY + def.height
      && furnitureCellSolid(def, cx - gridX, cy - gridY);

    for (const other of players) {
      if (other.roomId !== roomId) continue;
      const { cx, cy } = playerCellAt(other.position.x, other.position.y);
      if (blocksCell(cx, cy)) return false;
    }

    // A player who left and comes back through a door lands on that door's
    // target cell, so solid furniture there would trap them on arrival.
    if (blocksCell(room.spawnX, room.spawnY)) return false;
    if (room.doors.some(d => (room.dream || room.id.startsWith('lmu_') || /^(branch|custom)_/.test(d.id)) && blocksCell(d.gridX, d.gridY))) return false;
    for (const d of Object.values(ROOMS).flatMap(source => source.doors)) {
      if (d.targetRoomId !== roomId) continue;
      if (blocksCell(d.targetGridX, d.targetGridY)) return false;
    }
  }


  for (const f of furniture) {
    const fDef = FURNITURE[f.defId];
    if (!fDef) continue;
    // Flat and wall-mounted pieces are exempt, so a rug or a curtain can sit
    // under anything else, and a wall piece never blocks another from going on
    // the same wall.
    if (def.floor || def.wall || fDef.floor || fDef.wall) continue;
    if (f.gridX < gridX + def.width && f.gridX + fDef.width > gridX && f.gridY < gridY + def.height && f.gridY + fDef.height > gridY) {
      return false;
    }
  }

  return true;
}

/**
 * Whether an NPC may be put down on a cell.
 *
 * Three things beyond "is the cell free", each of which has bitten:
 *
 *  - The whole territory has to fit inside the room. The leash is measured from home
 *    per axis, so an NPC placed against a wall would spend its life unable to pick a
 *    target on one side and quietly stand there. Refusing the placement is clearer
 *    than an NPC that looks stuck.
 *  - Not on top of a player, who would be standing inside it.
 *  - Not on a cell that already has an NPC, since two on one cell overlap into a
 *    single unreadable sprite and share a tile the escape logic will fight over.
 */
export function canPlaceNpc(players: Iterable<Player>, furniture: Furniture[], npcs: NpcBrain[], roomId: string, defId: string, gridX: number, gridY: number): boolean {
  if (!Number.isInteger(gridX) || !Number.isInteger(gridY) ||
      typeof defId !== 'string' || !Object.prototype.hasOwnProperty.call(NPCS, defId)) return false;
  const def = NPCS[defId];
  if (!def) return false;

  const room = ROOMS[roomId];
  if (!room) return false;

  if (npcs.length >= MAX_NPCS_PER_ROOM) return false;

  const cols = room.width;
  const rows = room.height;
  const r = def.wanderRadius;
  if (gridX - r < 0 || gridX + r >= cols || gridY - r < 0 || gridY + r >= rows) return false;

  if (playerBlocked(room, gridX * MAP_CELL, gridY * MAP_CELL, furniture)) {
    return false;
  }

  for (const other of players) {
    if (other.roomId !== roomId) continue;
    const { cx, cy } = playerCellAt(other.position.x, other.position.y);
    if (cx === gridX && cy === gridY) return false;
  }

  for (const npc of npcs) {
    const { cx, cy } = playerCellAt(npc.position.x, npc.position.y);
    if (cx === gridX && cy === gridY) return false;
  }

  return true;
}
