import type { TileEdits } from './tiles.js';
/** The one grid everything snaps to: collision, player steps, and furniture. */
export const MAP_CELL = 16;
/** Player walk speed in pixels per second. */
export const PLAYER_SPEED = 40;

/** Movement is tile-stepped: one cell per step, tweened over this duration. */
export const STEP_DURATION_MS = (MAP_CELL / PLAYER_SPEED) * 1000;

/** Pixi's ticker delta is 1 at 60fps; used to convert durations to frames. */
export const MS_PER_FRAME = 1000 / 60;
export const STEP_FRAMES = STEP_DURATION_MS / MS_PER_FRAME;

/**
 * A player at position (x, y) occupies exactly one cell starting at that point.
 * Because `x`/`y` are always cell origins, the hitbox can never straddle a seam.
 */
export const PLAYER_HITBOX = { x: 0, y: 0, w: MAP_CELL, h: MAP_CELL };

/** Distance from a sprite frame's center down to the character's feet. */
export const SPRITE_FOOT_OFFSET = 13;

/** Depth shared by moving actors and player-level events. */
export function actorDepth(y:number): number {
  return y + MAP_CELL/2;
}
/** Sprite center offset from the occupied cell's top-left corner. */
export const SPRITE_CENTER_DX = MAP_CELL / 2;
export const SPRITE_CENTER_DY = MAP_CELL / 2 - SPRITE_FOOT_OFFSET;

/** Chat bubble offset from the player's top-left cell corner. */
export const BUBBLE_DX = MAP_CELL / 2;
export const BUBBLE_DY = -SPRITE_FOOT_OFFSET - 10;

/** True when a position lands exactly on a cell origin. */
export function isCellAligned(x: number, y: number): boolean {
  return Number.isInteger(x / MAP_CELL) && Number.isInteger(y / MAP_CELL);
}

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Position {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GridPosition {
  tileX: number;
  tileY: number;
}

export interface Player {
  id: string;
  name: string;
  position: Position;
  direction: Direction;
  moving: boolean;
  /** Seated pose. Carried on the player so late joiners see it via room_state. */
  sitting: boolean;
  /**
   * The piece this player is seated on, when the sit came from using a piece
   * rather than sitting down where they stood.
   *
   * Absent means a floor sit. It is needed because a seated player is pinned to
   * the piece's own footprint, so standing up has to work out which piece to
   * step off and which way to face: once they are sitting on top of it, their
   * position alone no longer says which way is "away from the furniture".
   */
  seatUid?: string;
  skin: string;
  roomId: string;
}

export interface FurnitureDef {
  id: string;
  name: string;
  /** Footprint in MAP_CELL units. */
  width: number;
  height: number;
  solid: boolean;
  /**
   * Optional per-cell override of `solid`, one string per row of the footprint
   * and one character per cell, where `#` blocks movement and anything else does
   * not. Lets a single piece be partly walk-through, e.g. a drying rack whose
   * legs are solid but whose middle you can walk under. Absent means the whole
   * footprint follows `solid`, which is the common case.
   */
  solidMask?: string[];
  interactive: boolean;
  interaction?: string;
  /**
   * Marks the piece as sit-on-able and says where the sitter ends up.
   *
   * `dx`/`dy` are cell offsets within the piece's own footprint, so the seat moves
   * with the piece and a seated player is genuinely on it rather than beside it.
   * `facing` is which way they look while seated; standing up reverses it, so they
   * always step off facing away from the furniture instead of into it.
   *
   * Only meaningful when `interactive` is set. A seatable piece does not toggle a
   * state on interaction, it seats the player.
   */
  seat?: { dx: number; dy: number; facing: Direction };
  /**
   * Fixed orientation for a piece that only ever faces one way.
   *
   * The TV ships a single sprite drawn facing north, so rather than let rotation
   * imply a facing that does not exist, the orientation is declared and the art
   * follows it. Anything reading the piece's direction (the light it throws) uses
   * this rather than a stored rotation, so rotating the art later only means
   * changing the sprite and this field together.
   */
  facing?: Direction;
  /**
   * Emits light while the piece is switched on, i.e. while its state is active.
   *
   * `radius` is the fully lit distance in stage pixels; the falloff out to it is
   * the same soft ramp the player's own light uses. `dx`/`dy` offset the centre
   * from the middle of the footprint in pixels, so a screen that faces north
   * throws its light north rather than sitting in its own middle.
   */
  light?: { radius: number; dx?: number; dy?: number };
  /** Lies flat on the floor: always drawn under players, never blocks movement. */
  floor?: boolean;
  /**
   * Mounted on a wall: always drawn under players too, and never blocks movement,
   * so the player walks along underneath it. Differs from `floor` only in draw
   * order between the two, and in being the piece a Z press targets when both
   * cover the same cell.
   */
  wall?: boolean;
  /**
   * Path to a sprite served from `public/`, drawn 1:1 at the footprint size.
   * When absent the renderer falls back to a solid placeholder block.
   */
  image?: string;
}

export interface Furniture {
  uid: string;
  defId: string;
  gridX: number;
  gridY: number;
  rotation: number;
  state?: string;
}

export function doorLanding(door:Door,direction:Direction):[number,number] | undefined {
  if (door.directions && !door.directions.includes(direction)) return;
  return door.landings ? door.landings[direction] : [door.targetGridX,door.targetGridY];
}

export interface Door {
  landings?: Partial<Record<Direction,[number,number]>>;
  id: string;
  /** Activate from this cell or an orthogonal neighbour instead of on arrival. */
  interact?: boolean;
  touch?: boolean;
  directions?: Direction[];
  gridX: number;
  gridY: number;
  width: number;
  height: number;
  targetRoomId: string;
  targetGridX: number;
  targetGridY: number;
}

export interface RoomDef {
  id: string;
  name: string;
  /** Width in MAP_CELL collision cells. */
  width: number;
  /** Height in MAP_CELL collision cells. */
  height: number;
  /** Background image drawn at 1:1. When absent, tiles are drawn from `collision`. */
  image?: string;
  chunkSize?: number;
  layers?: {
    ground?:string;
    front?:string;
    eventAtlas?:string;
    objects?:{x:number;y:number;layer:0|1|2;frame:number;translucent?:boolean}[];
  };
  importNote?: string;
  baseTiles?: string[][];
  art?: TileEdits;
  depth?: number;
  dream?: { seed: number; lane: number; theme: number; oddity: number };
  /** 0 = walkable, 1 = blocked. Row-major, [y][x]. */
  collision: number[][];
  /** RPG Maker edge bits indexed by y * width + x. Absent means unrestricted. */
  passages?: Record<number,number>;
  /** Original binary value at event-modified cells, for legacy layouts. */
  eventTiles?: Record<number,number>;
  /** Door rectangles use MAP_CELL coordinates. */
  doors: Door[];
  /** Spawn point in MAP_CELL coordinates. */
  spawnX: number;
  spawnY: number;
  /**
   * Facing on arrival, applied by the server so every client sees the same
   * thing. Defaults to 'down' when absent.
   */
  facing?: Direction;
}

/**
 * A wandering NPC as clients see it.
 *
 * Same shape as a player, minus the things that only make sense for a person: no
 * skin, no sitting, no seat. `moving` is carried explicitly so the client can stop
 * the walk cycle the moment the NPC settles, rather than leaving it mid-stride
 * until the next message happens to arrive.
 *
 * `home` is the cell it wanders around, in world pixels like `position`. It is on the
 * wire because a client cannot derive it: the leash centre is per instance, and two
 * NPCs of the same def in one room would be indistinguishable from the def table
 * alone. The map tool draws it. The rest of the wander state -- target, timers,
 * accumulators -- stays server-side.
 */
export interface Npc {
  id: string;
  defId: string;
  roomId: string;
  position: Position;
  home: Position;
  direction: Direction;
  moving: boolean;
}

export type MapSummary = Pick<RoomDef, 'id' | 'name' | 'image' | 'width' | 'height' | 'importNote'>;

export interface RoomState {
  arrivalMusic?:import('./world.js').MusicChange;
  imported?: Omit<RoomDef, 'collision'>;
  art: TileEdits;
  roomId: string;
  furniture: Furniture[];
  collision: number[][];
}
