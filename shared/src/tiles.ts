import type { RoomDef } from './types.js';
import { BASE_MAPS, SOURCES } from './tileCatalog.js';
export { BASE_MAPS, SOURCES };

export type ArtLayer = 'ground' | 'foreground';
export type TileEdits = Record<string, string>;
export type Paint = { layer: ArtLayer; cx: number; cy: number; tile: string | null };

export function artKey({ layer, cx, cy }: Omit<Paint, 'tile'>) {
  return `${layer}:${cx}:${cy}`;
}

export function validPaint(room: RoomDef, { layer, cx, cy, tile }: Paint) {
  return (layer === 'ground' || layer === 'foreground') &&
    Number.isInteger(cx) && Number.isInteger(cy) && cx >= 0 && cy >= 0 &&
    cx < room.width && cy < room.height &&
    (tile === null || (typeof tile === 'string' && Object.prototype.hasOwnProperty.call(SOURCES, tile)));
}

export function originalTile(room: RoomDef, cx: number, cy: number) {
  return (room.baseTiles ?? BASE_MAPS[room.id])?.[cy]?.[cx];
}

export function tileAt(room: RoomDef, cell: Omit<Paint, 'tile'>) {
  return room.art?.[artKey(cell)] ?? (cell.layer === 'ground' ? originalTile(room, cell.cx, cell.cy) : undefined);
}

export function applyPaint(room: RoomDef, edit: Paint) {
  const key = artKey(edit);
  const art = room.art ??= {};
  if (edit.tile === null || (edit.layer === 'ground' && edit.tile === originalTile(room, edit.cx, edit.cy))) {
    delete art[key];
  } else art[key] = edit.tile;
}

// Keep the rest of a layout usable if an atlas loses a tile.
export function readArt(room: RoomDef, raw: unknown): TileEdits {
  const art: TileEdits = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return art;
  for (const [key, tile] of Object.entries(raw)) {
    const match = /^(ground|foreground):(\d+):(\d+)$/.exec(key);
    if (!match || typeof tile !== 'string') continue;
    const cell = { layer: match[1] as ArtLayer, cx: Number(match[2]), cy: Number(match[3]), tile };
    if (validPaint(room, cell)) art[artKey(cell)] = tile;
  }
  return art;
}
