import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  cleanName, randomName, resolveSkin, ROOMS, STARTING_ROOM, MAP_CELL, playerBlocked,
  type ClientMessage, type Furniture, type Player,
} from '@fimikki/shared';

type Join = Extract<ClientMessage, { type: 'join' }>;
type Layouts = ReadonlyMap<string, Furniture[]>;
type Saved = { name: string; skin: string; room_id: string; x: number; y: number };

export function profileKey(token: unknown) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return;
  return createHash('sha256').update(token).digest('hex');
}

// Furniture and walls can change while a player is away. Prefer the closest
// walkable cell, then try home if the entire saved room is unavailable.
function arrival(saved: Saved | undefined, layouts: Layouts, unavailable:(id:string)=>boolean) {
  const preferred = saved && Object.prototype.hasOwnProperty.call(ROOMS, saved.room_id)
    ? saved.room_id : STARTING_ROOM;
  for (const roomId of new Set([preferred, STARTING_ROOM, ...Object.keys(ROOMS)])) {
    if (unavailable(roomId)) continue;
    const room = ROOMS[roomId];
    const pieces = layouts.get(roomId) ?? [];
    const valid = saved && saved.room_id === roomId &&
      Number.isInteger(saved.x / MAP_CELL) && Number.isInteger(saved.y / MAP_CELL) &&
      saved.x >= 0 && saved.x < room.width * MAP_CELL &&
      saved.y >= 0 && saved.y < room.height * MAP_CELL;
    const x = valid ? saved.x : room.spawnX * MAP_CELL;
    const y = valid ? saved.y : room.spawnY * MAP_CELL;
    if (!playerBlocked(room, x, y, pieces)) return { roomId, position: { x, y } };

    let best = Infinity;
    let position;
    for (let cy = 0; cy < room.height; cy++) {
      for (let cx = 0; cx < room.width; cx++) {
        const px = cx * MAP_CELL, py = cy * MAP_CELL;
        const distance = Math.abs(px - x) + Math.abs(py - y);
        if (distance < best && !playerBlocked(room, px, py, pieces)) {
          best = distance;
          position = { x: px, y: py };
        }
      }
    }
    if (position) return { roomId, position };
  }
  // Even a completely painted world must remain accessible to the editor.
  const home = ROOMS[STARTING_ROOM];
  return { roomId: STARTING_ROOM, position: { x: home.spawnX * MAP_CELL, y: home.spawnY * MAP_CELL } };
}

export function openProfiles(directory: string) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'fimikki.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (
      token_hash TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      skin TEXT NOT NULL,
      room_id TEXT NOT NULL,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL
    ) STRICT;
  `);
  const lookup = db.prepare('SELECT name, skin, room_id, x, y FROM players WHERE token_hash = ?');
  const save = db.prepare(`
    INSERT INTO players (token_hash, name, skin, room_id, x, y) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(token_hash) DO UPDATE SET
      name = excluded.name, skin = excluded.skin, room_id = excluded.room_id,
      x = excluded.x, y = excluded.y
  `);

  // Profile keys stay private. Public Player objects are sent to the whole room.
  const sessions = new WeakMap<Player, { key: string; last?: string }>();
  return {
    restore(id: string, message: Join, key: string | undefined, layouts: Layouts, ensureRoom: (id: string) => void, unavailable:(id:string)=>boolean=()=>false): Player {
      const saved = key ? lookup.get(key) as Saved | undefined : undefined;
      if (saved) ensureRoom(saved.room_id);
      const { roomId, position } = arrival(saved, layouts, unavailable);
      const player: Player = {
        id, roomId, position,
        name: cleanName(saved?.name) ?? cleanName(message.name) ?? randomName(),
        skin: resolveSkin(saved?.skin ?? message.skin),
        direction: ROOMS[roomId].facing ?? 'down',
        moving: false, sitting: false,
      };
      if (key) sessions.set(player, { key });
      return player;
    },
    persist(player: Player) {
      const session = sessions.get(player);
      if (!session) return;
      const fields = [player.name, player.skin, player.roomId, player.position.x, player.position.y];
      const signature = JSON.stringify(fields);
      if (signature === session.last) return;
      save.run(session.key, ...fields);
      session.last = signature;
    },
    close() { db.close(); },
  };
}
