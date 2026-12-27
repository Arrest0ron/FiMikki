/**
 * Per-room persistence for the two things players change: furniture placement and
 * painted collision tiles.
 *
 * One JSON file per room under `FIMIKKI_DATA_DIR` (default `server/data`). Per
 * room rather than one combined file, because the failure modes are per room: a
 * truncated or hand-mangled file costs you the balcony and nothing else, painting
 * a tile in one room does not rewrite the other two, and resetting a room is
 * deleting one file.
 *
 * There is deliberately no reset path in the player UI. The painted tiles are the
 * map, and a button that wipes them is one misclick from unrecoverable, whereas
 * the same button for furniture alone would be inconsistently reassuring. So the
 * escape hatch stays out of band: delete the file, restart.
 *
 * Two properties the rest of this file exists to guarantee:
 *
 * - Writes are atomic. Every save goes to a temp file and is renamed over the
 *   target, so a crash mid-write cannot leave truncated JSON. Renaming within a
 *   directory is atomic on every platform this runs on, which is why the temp file
 *   is a sibling and not somewhere else on the disk.
 * - Loads are validated, never trusted. These files are hand-editable and they
 *   outlive the code that wrote them, so a save from an older build, or one whose
 *   room has since been resized, must not be able to stop the server booting or
 *   feed the collision code a grid of the wrong shape.
 */
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  readdirSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArt, type TileEdits, ROOMS, FURNITURE, type Furniture, type RoomDef } from '@fimikki/shared';

/**
 * Bumped when the on-disk shape changes incompatibly. A file written by a different
 * version is skipped rather than guessed at, because a half-understood save is
 * worse than a blank canvas the player can repaint.
 */
const SAVE_VERSION = 1;

/** How long to wait after the last edit before writing. */
const WRITE_DEBOUNCE_MS = 250;

const serverRoot = fileURLToPath(new URL('..', import.meta.url));
export const DATA_DIR = resolve(process.env.FIMIKKI_DATA_DIR || join(serverRoot, 'data'));

/** Where a room's save lives. Also used in warnings, so the player can delete it. */
export function savePathFor(roomId: string): string {
  return join(DATA_DIR, `${roomId}.json`);
}

export interface RoomSave {
  openPassages?:number[];
  art: TileEdits;
  collision: number[][];
  furniture: Furniture[];
}

/**
 * The on-disk shape. Carries the room's size as well as the contents, so a save
 * left over from a differently sized room is detected instead of being stretched
 * over the current grid.
 */
export interface RoomSaveFile extends RoomSave {
  version: number;
  width: number;
  height: number;
}

/**
 * Rooms with unsaved edits, and the timer for the batch. A room is written once
 * per quiet period rather than once per message, because painting a wall arrives
 * as a stream of individual tile_set messages.
 */
const pending = new Map<string, ReturnType<typeof setTimeout>>();

/** Resolves the current contents of a room at flush time, so nothing goes stale. */
type Snapshot = () => RoomSave;

const snapshots = new Map<string, Snapshot>();

/**
 * Registers how to read a room's current state. Registered at boot rather than
 * passed per call so that the debounced write always captures the live state,
 * not whatever it was when the timer was set.
 */
export function unwatch(roomId: string) {
  if (pending.has(roomId)) return false;
  snapshots.delete(roomId);
  return true;
}

export function watch(roomId: string, snapshot: Snapshot): void {
  snapshots.set(roomId, snapshot);
}

export function loadAll(ids = Object.keys(ROOMS)): Map<string, RoomSave> {
  const loaded = new Map<string, RoomSave>();

  for (const roomId of ids) {
    if (!isSafeRoomId(roomId)) {
      console.warn(`room "${roomId}": cannot be saved, its id is not usable as a filename`);
      continue;
    }
    const path = savePathFor(roomId);
    if (!existsSync(path)) continue; // No save yet: the authored room is used as-is.

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (err) {
      console.warn(
        `room "${roomId}": could not read ${path}, using the blank canvas.\n` +
          `  ${err instanceof Error ? err.message : String(err)}\n` +
          `  Delete that file to start the room over.`
      );
      continue;
    }

    const result = validate(parsed, ROOMS[roomId], roomId, path);
    if (result) {
      const room=ROOMS[roomId];
      if (room.passages) for (const i of result.openPassages ?? []) room.passages[i]=15;
      loaded.set(roomId,result);
    }
  }

  return loaded;
}

/**
 * Checks a parsed save against the room it claims to describe. Returns the usable
 * parts, or null if the file cannot be trusted at all.
 *
 * A mismatch in the grid shape is fatal to the save but not to the room: the
 * room keeps its authored grid. Resizing would be worse, because it would invent
 * walls or delete them in a way nobody asked for and cannot easily undo.
 *
 * `problems`, when given, collects the rejection reasons instead of relying on the
 * log alone. `tools/room-layout.mjs` needs to tell someone *why* their file was
 * refused, and a library that can only answer by writing to stdout is awkward to
 * reuse.
 */
function validate(
  raw: unknown,
  room: RoomDef,
  roomId: string,
  path: string,
  problems?: string[]
): RoomSave | null {
  const bad = (reason: string): null => {
    problems?.push(reason);
    console.warn(
      `room "${roomId}": ignoring ${path}, ${reason}.\n` +
        '  The room falls back to its blank canvas. Delete that file to retry.'
    );
    return null;
  };

  if (typeof raw !== 'object' || raw === null) return bad('it is not an object');
  const save = raw as Record<string, unknown>;

  if (save.version !== SAVE_VERSION) {
    return bad(`it was written by a different version (found ${JSON.stringify(save.version)}, expected ${SAVE_VERSION})`);
  }
  if (save.width !== room.width || save.height !== room.height) {
    return bad(
      `it describes a ${String(save.width)}x${String(save.height)} room but "${roomId}" is now ` +
        `${room.width}x${room.height}`
    );
  }

  // Collision: rebuilt row by row rather than trusted, so a short row or a string
  // where a number belongs cannot reach the movement code.
  const rawCollision = save.collision;
  if (!Array.isArray(rawCollision) || rawCollision.length !== room.height) {
    return bad('its collision grid has the wrong number of rows');
  }
  const collision: number[][] = [];
  for (let y = 0; y < room.height; y++) {
    const row = rawCollision[y];
    if (!Array.isArray(row) || row.length !== room.width) {
      return bad(`collision row ${y} is not ${room.width} cells wide`);
    }
    const out = new Array<number>(room.width);
    for (let x = 0; x < room.width; x++) {
      const value = row[x];
      if (value !== 0 && value !== 1) return bad(`collision cell ${x},${y} is not open or blocked`);
      out[x] = value;
    }
    collision.push(out);
  }

  // Legacy saves contain the entire pre-event floor. Only migrate untouched
  // cells, and retain explicit full openings after future restarts.
  const openPassages:number[] | undefined=room.passages ? [] : undefined;
  if (openPassages) {
    if (Array.isArray(save.openPassages)) {
      for (const i of save.openPassages) if (Number.isInteger(i) && i>=0 && i<room.width*room.height)
        openPassages.push(i);
    } else {
      for (const [index,old] of Object.entries(room.eventTiles ?? {})) {
        const y=Math.floor(+index/room.width),x=+index%room.width;
        if (collision[y][x]===old) collision[y][x]=room.collision[y][x];
        else if (!collision[y][x]) openPassages.push(+index);
      }
    }
  }

  // Furniture: bad pieces are dropped individually rather than failing the room.
  // One deleted def should cost one piece, not the whole layout.
  const rawFurniture = save.furniture;
  const furniture: Furniture[] = [];
  if (rawFurniture !== undefined) {
    if (!Array.isArray(rawFurniture)) return bad('its furniture list is not an array');
    const seen = new Set<string>();
    for (const entry of rawFurniture) {
      const piece = validateFurniture(entry, room, roomId);
      if (!piece) continue;
      if (seen.has(piece.uid)) {
        console.warn(`room "${roomId}": dropped a second piece with uid ${piece.uid}`);
        continue;
      }
      seen.add(piece.uid);
      furniture.push(piece);
    }
  }

  return { collision, openPassages, furniture, art: readArt(room, save.art) };
}

function validateFurniture(entry: unknown, room: RoomDef, roomId: string): Furniture | null {
  const drop = (why: string): null => {
    console.warn(`room "${roomId}": dropped a saved furniture entry, ${why}`);
    return null;
  };
  if (typeof entry !== 'object' || entry === null) return drop('it is not an object');
  const f = entry as Record<string, unknown>;

  if (typeof f.uid !== 'string' || f.uid === '') return drop('it has no uid');
  if (typeof f.defId !== 'string' || !FURNITURE[f.defId]) {
    return drop(`"${String(f.defId)}" is not a furniture def any more`);
  }
  if (!Number.isInteger(f.gridX) || !Number.isInteger(f.gridY)) {
    return drop('its grid position is not a whole cell');
  }
  const def = FURNITURE[f.defId];
  const gx = f.gridX as number;
  const gy = f.gridY as number;
  if (gx < 0 || gy < 0 || gx + def.width > room.width || gy + def.height > room.height) {
    return drop(`it sits at ${gx},${gy}, outside the room`);
  }

  // Rotation is normalised for a fixed-facing def here for the same reason the
  // placement handler normalises it: a TV has one sprite and its facing is the art.
  const rotation = def.facing ? 0 : normalizeRotation(f.rotation);
  return {
    uid: f.uid,
    defId: f.defId,
    gridX: gx,
    gridY: gy,
    rotation,
  };
}

function normalizeRotation(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ((Math.round(n) % 4) + 4) % 4;
}

/**
 * A room id has to be usable as a filename. The ids come from ROOMS, so this should
 * never fire, but the value reaches the filesystem as a path in both directions and
 * a future room definition should not be able to point a read or a write outside
 * the data directory.
 */
function isSafeRoomId(roomId: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(roomId);
}

/** Queues a room to be written once the edits stop arriving. */
export function markDirty(roomId: string): void {
  const existing = pending.get(roomId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    pending.delete(roomId);
    writeRoom(roomId);
  }, WRITE_DEBOUNCE_MS);

  // A pending write must not be the reason the process stays alive.
  timer.unref?.();
  pending.set(roomId, timer);
}

/**
 * Writes one room immediately. Synchronous because the callers are a debounce
 * timer and a shutdown hook: both want the write done before they return, and the
 * files are a few hundred bytes.
 */
function writeRoom(roomId: string): void {
  const snapshot = snapshots.get(roomId);
  if (!snapshot) return;

  const { collision, furniture, art } = snapshot();
  const room = ROOMS[roomId];
  if (!room) return;

  writePayload(roomId, {
    version: SAVE_VERSION,
    width: room.width,
    height: room.height,
    openPassages: room.passages && Object.keys(room.passages).map(Number).filter(i=>room.passages![i]===15),
    collision,
    art,
    furniture,
  });
}

/**
 * Writes a save through a temp file and renames it over the target.
 *
 * Rename is the atomic part, so a crash mid-write leaves the previous save intact
 * rather than a truncated file that would silently cost the whole layout.
 */
function writePayload(roomId: string, payload: RoomSaveFile): boolean {
  const path = savePathFor(roomId);
  const temp = `${path}.tmp`;
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    renameSync(temp, path);
    return true;
  } catch (err) {
    console.error(
      `room "${roomId}": could not save to ${path}`,
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

/**
 * Reads a room's save as text, for backup and for `tools/room-layout.mjs`.
 *
 * Deliberately returns the raw bytes rather than the validated form: this is the
 * escape hatch for a save the server would refuse to load, so it has to hand back
 * whatever is actually on disk even when that is broken. `valid` says whether the
 * server would currently accept it, which is informational.
 */
export function exportRoom(roomId: string): { json: string; valid: boolean; problems: string[] } | null {
  const room = ROOMS[roomId];
  if (!room) throw new Error(`unknown room "${roomId}"`);
  const path = savePathFor(roomId);
  if (!existsSync(path)) return null;

  const json = readFileSync(path, 'utf8');
  const problems: string[] = [];
  try {
    const valid = validate(JSON.parse(json), room, roomId, path, problems) !== null;
    return { json, valid, problems };
  } catch (err) {
    problems.push(err instanceof Error ? err.message : String(err));
    return { json, valid: false, problems };
  }
}

/**
 * Writes a save from text, after the same validation the boot path uses.
 *
 * Refuses rather than repairing. A hand-edited file that is close enough to load
 * but not quite right would be accepted as-is and quietly change the map, and the
 * person editing it has no way to see what changed. Rejecting says what is wrong.
 */
export function importRoom(roomId: string, json: string): { ok: boolean; problems: string[] } {
  const room = ROOMS[roomId];
  if (!room) return { ok: false, problems: [`unknown room "${roomId}"`] };

  const problems: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    return { ok: false, problems: [`not valid JSON: ${err instanceof Error ? err.message : err}`] };
  }

  const save = validate(parsed, room, roomId, savePathFor(roomId), problems);
  if (!save) return { ok: false, problems };
  if (
    !writePayload(roomId, {
      version: SAVE_VERSION,
      width: room.width,
      height: room.height,
      ...save,
    })
  ) {
    return { ok: false, problems: [`could not write ${savePathFor(roomId)}`] };
  }
  return { ok: true, problems };
}

/**
 * Writes everything still queued. Called on the way out so the last edit before a
 * shutdown is not the one that gets lost.
 */
export function flush(): void {
  for (const [roomId, timer] of pending) {
    clearTimeout(timer);
    pending.delete(roomId);
    writeRoom(roomId);
  }
}

/**
 * The highest furniture number already on disk, so the counter can start above it.
 *
 * Without this, restarting resets the counter to zero and the next placement is
 * handed a uid that a saved piece already has. Removal finds by uid and overlap
 * checks compare uids, so a duplicate does not fail loudly, it removes the wrong
 * bed.
 */
export function highestFurnitureNumber(): number {
  let highest = 0;
  let entries: string[];
  try {
    entries = readdirSync(DATA_DIR);
  } catch {
    return 0; // No directory yet, so nothing has been saved.
  }

  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as Record<string, unknown>;
      const list = parsed.furniture;
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        const uid = (entry as { uid?: unknown } | null)?.uid;
        if (typeof uid !== 'string') continue;
        const match = /^f_(\d+)$/.exec(uid);
        if (!match) continue;
        const n = Number(match[1]);
        if (Number.isFinite(n) && n > highest) highest = n;
      }
    } catch {
      // A file we cannot parse contributes nothing to the counter. loadAll has
      // already warned about it, and the room falls back to its canvas.
    }
  }
  return highest;
}