import {
  MAP_CELL,
  PLAYER_HITBOX,
  isCellAligned,
  type RoomDef,
  type Rect,
  type Furniture,
  type FurnitureDef,
  type Direction,
} from './types.js';
import { FURNITURE } from './furniture.js';

export const OPEN = 0;
export const BLOCKED = 1;

export function roomWidth(room: RoomDef): number {
  return room.width * MAP_CELL;
}

export function roomHeight(room: RoomDef): number {
  return room.height * MAP_CELL;
}

/** Furniture shares the player's MAP_CELL grid, so both counts are the cell counts. */
export function furnitureGridWidth(room: RoomDef): number {
  return room.width;
}

export function furnitureGridHeight(room: RoomDef): number {
  return room.height;
}

/**
 * True when one cell of a piece blocks movement, with `ix`/`iy` relative to the
 * piece's own top-left. Honours `solidMask` for pieces that are only partly
 * solid. Floor- and wall-mounted pieces are never solid, so the player can walk
 * over or under them.
 */
export function furnitureCellSolid(def: FurnitureDef, ix: number, iy: number): boolean {
  if (def.floor || def.wall) return false;
  if (!def.solid) return false;
  if (def.solidMask) {
    const row = def.solidMask[iy];
    return !!row && row[ix] === '#';
  }
  return true;
}

/** True when the furniture at this position blocks movement. */
export function furnitureBlocksCell(
  furniture: Iterable<Furniture>,
  cx: number,
  cy: number
): boolean {
  for (const item of furniture) {
    const def = FURNITURE[item.defId];
    if (!def) continue;
    const ix = cx - item.gridX;
    const iy = cy - item.gridY;
    if (ix < 0 || iy < 0 || ix >= def.width || iy >= def.height) continue;
    if (furnitureCellSolid(def, ix, iy)) return true;
  }
  return false;
}

/** True when any solid cell of any furniture piece overlaps the given rectangle. */
export function furnitureBlocksRect(
  furniture: Iterable<Furniture>,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  for (const item of furniture) {
    const def = FURNITURE[item.defId];
    if (!def) continue;
    // Walk the piece's own cells, skipping whole rows and columns that cannot
    // reach the rectangle. A mask makes the cells a piece actually occupies
    // sparser than its footprint, so testing the footprint as one rect would
    // wrongly report a hit for the open cells.
    for (let iy = 0; iy < def.height; iy++) {
      const cy = item.gridY + iy;
      if ((cy + 1) * MAP_CELL <= y || cy * MAP_CELL >= y + h) continue;
      for (let ix = 0; ix < def.width; ix++) {
        const cx = item.gridX + ix;
        if ((cx + 1) * MAP_CELL <= x || cx * MAP_CELL >= x + w) continue;
        if (furnitureCellSolid(def, ix, iy)) return true;
      }
    }
  }
  return false;
}

export function cellBlocked(room: RoomDef, cx: number, cy: number): boolean {
  if (cy < 0 || cy >= room.height || cx < 0 || cx >= room.width) return true;
  const row = room.collision[cy];
  if (!row) return true;
  return row[cx] === BLOCKED;
}

export const passageSteps = [
  {dx:0,dy:1,bit:1,reverse:8,label:'↓'},
  {dx:-1,dy:0,bit:2,reverse:4,label:'←'},
  {dx:1,dy:0,bit:4,reverse:2,label:'→'},
  {dx:0,dy:-1,bit:8,reverse:1,label:'↑'},
] as const;

export function passageMask(room:RoomDef,x:number,y:number) {
  return cellBlocked(room,x,y) ? 0 : room.passages?.[y*room.width+x] ?? 15;
}

export function canStep(room:RoomDef,x:number,y:number,nx:number,ny:number):boolean {
  const edge=passageSteps.find(s=>s.dx===nx-x && s.dy===ny-y);
  // A builder may paint underneath a player. Allow them to leave the wall.
  const source=passageMask(room,x,y) || 15;
  return !!edge && !!(source & edge.bit) && !!(passageMask(room,nx,ny) & edge.reverse);
}

export function paintCollision(room:RoomDef,x:number,y:number,blocked:boolean) {
  setCell(room.collision,x,y,blocked ? BLOCKED : OPEN);
  if (room.passages && !blocked) room.passages[y*room.width+x]=15;
}

export function rectBlocked(room: RoomDef, x: number, y: number, w: number, h: number): boolean {
  if (w <= 0 || h <= 0) return false;
  const x0 = Math.floor(x / MAP_CELL);
  const y0 = Math.floor(y / MAP_CELL);
  const x1 = Math.floor((x + w - 1) / MAP_CELL);
  const y1 = Math.floor((y + h - 1) / MAP_CELL);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (cellBlocked(room, cx, cy)) return true;
    }
  }
  return false;
}

export function playerCellAt(x: number, y: number): { cx: number; cy: number } {
  return { cx: Math.floor(x / MAP_CELL), cy: Math.floor(y / MAP_CELL) };
}

export function playerHitbox(x: number, y: number): Rect {
  return { x: x + PLAYER_HITBOX.x, y: y + PLAYER_HITBOX.y, w: PLAYER_HITBOX.w, h: PLAYER_HITBOX.h };
}

/**
 * True when the player's single occupied cell is blocked, by map collision or by
 * solid furniture. Both client prediction and server validation use this so a
 * step the client allows is never rejected by the server.
 */
export function playerBlocked(
  room: RoomDef,
  x: number,
  y: number,
  furniture: Iterable<Furniture> = []
): boolean {
  if (!isCellAligned(x, y)) return true;
  const { cx, cy } = playerCellAt(x, y);
  if (cellBlocked(room, cx, cy)) return true;
  return furnitureBlocksCell(furniture, cx, cy);
}

export function cloneCollision(room: RoomDef): number[][] {
  return room.collision.map((row) => row.slice());
}

/** The cell a piece's seat occupies, in grid coordinates. */
export function seatCell(furniture: Furniture, def: FurnitureDef): { cx: number; cy: number } | null {
  if (!def.seat) return null;
  return { cx: furniture.gridX + def.seat.dx, cy: furniture.gridY + def.seat.dy };
}

/** The opposite of a direction, i.e. which way "away from this" points. */
export function reverseDirection(dir: Direction): Direction {
  if (dir === 'up') return 'down';
  if (dir === 'down') return 'up';
  if (dir === 'left') return 'right';
  return 'left';
}

const AWAY_STEPS: Record<Direction, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

/**
 * Where a player stands back up to after leaving a piece, and which way they
 * face while doing it.
 *
 * A seated player is pinned inside the piece's footprint, which for anything
 * solid is a cell they are not allowed to stand in, so standing up has to place
 * them on a walkable cell next to the piece. They face `reverseDirection` of the
 * seat's facing, which puts them looking away from the furniture rather than into
 * it, and the search prefers that direction so they end up on the side they got
 * on from.
 *
 * Returns the seat's own cell when that is walkable, which is the case for floor
 * pieces: a pillow does not block anything, so there is nowhere to step to and
 * rising in place is correct.
 */
export function standUpSpot(
  room: RoomDef,
  furniture: Iterable<Furniture>,
  seatCx: number,
  seatCy: number,
  seatedFacing: Direction,
): { x: number; y: number; facing: Direction } {
  const away = reverseDirection(seatedFacing);
  const back = AWAY_STEPS[away];
  const list = [...furniture];

  // The seat's own cell comes first, because a floor piece does not block
  // movement: there is nothing to step off, so rising in place is the correct
  // outcome and moving the player off a pillow just looks like the pillow was
  // never used. Anything solid falls through to the neighbours.
  //
  // After that, straight back is preferred, then forward, then the flanks. That
  // order means a bed puts the player on the side they got on from, which is the
  // side with room on it.
  const order: { cx: number; cy: number; facing: Direction }[] = [
    { cx: seatCx, cy: seatCy, facing: away },
    { cx: seatCx + back.dx, cy: seatCy + back.dy, facing: away },
    { cx: seatCx - back.dx, cy: seatCy - back.dy, facing: seatedFacing },
    { cx: seatCx + back.dy, cy: seatCy + back.dx, facing: away },
    { cx: seatCx - back.dy, cy: seatCy - back.dx, facing: away },
  ];

  for (const cell of order) {
    if (!playerBlocked(room, cell.cx * MAP_CELL, cell.cy * MAP_CELL, list)) {
      return {
        x: cell.cx * MAP_CELL,
        y: cell.cy * MAP_CELL,
        facing: cell.facing,
      };
    }
  }

  // Every neighbour is blocked, which means the piece is walled in. Standing up
  // where they were seated is the only thing left that is guaranteed to be
  // somewhere, and the server would reject any move out of it until they do.
  return { x: seatCx * MAP_CELL, y: seatCy * MAP_CELL, facing: away };
}

export function makeCollision(width: number, height: number, fill = OPEN): number[][] {
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) rows.push(new Array<number>(width).fill(fill));
  return rows;
}

export function setCell(collision: number[][], cx: number, cy: number, value: number): void {
  if (cy < 0 || cy >= collision.length) return;
  const row = collision[cy];
  if (!row || cx < 0 || cx >= row.length) return;
  row[cx] = value;
}

export function fillRect(
  collision: number[][],
  x: number,
  y: number,
  w: number,
  h: number,
  value: number
): void {
  for (let cy = y; cy < y + h; cy++) {
    for (let cx = x; cx < x + w; cx++) setCell(collision, cx, cy, value);
  }
}
