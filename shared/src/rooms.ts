import { FIRST_DREAM } from './dreams.js';
import type { RoomDef, Door } from './types.js';
import { makeCollision } from './collision.js';

/**
 * Room definitions.
 *
 * The `collision` grids here are a **seed, not the map**. Once a room has been
 * painted in game, its real layout lives in `server/data/<roomId>.json` and this
 * grid is ignored entirely at boot -- the save wins. Editing the seed has no
 * effect on a room that already has a save, which is a confusing thing to
 * discover, so:
 *
 *  - To move walls, use the map tool in game (key M), or edit the JSON with
 *    `node server/tools/room-layout.mjs`.
 *  - To change a room's `width`/`height`, edit it here, then delete that room's
 *    save. A save whose size no longer matches is refused rather than stretched,
 *    because resizing would invent walls or delete them with nobody asking.
 *  - A room with no save file starts from the seed below, so deleting a save is
 *    how you deliberately go back to a blank canvas.
 */
export const ROOMS: Record<string, RoomDef> = {
  main_room: {
    id: 'main_room',
    name: 'Home',
    width: 20,
    height: 15,
    image: '/sprites/home.png',
    // Seed only: overridden by server/data/main_room.json once that room is saved.
    collision: makeCollision(20, 15),
    doors: [
      {
        id: 'door_balcony',
        gridX: 9,
        gridY: 3,
        width: 2,
        height: 2,
        targetRoomId: 'balcony',
        // Arrival on the balcony.
        targetGridX: 10,
        targetGridY: 14,
      },
      {
        id: 'door_lower',
        gridX: 14,
        gridY: 7,
        width: 2,
        height: 1,
        targetRoomId: 'lower_room',
        // Arrival on the lower room's floor.
        targetGridX: 12,
        targetGridY: 7,
      },
    ],
    spawnX: 10,
    spawnY: 8,
  },
  balcony: {
    id: 'balcony',
    name: 'Balcony',
    // Matches balcony.png, which is 320x256 at 16px per cell.
    width: 20,
    height: 16,
    image: '/sprites/balcony.png',
    // Seed only: overridden by server/data/balcony.json once that room is saved.
    collision: makeCollision(20, 16),
    doors: [
      {
        id: 'door_main',
        // A 2x1 threshold across the bottom edge, on cells (9,15) and (10,15).
        gridX: 9,
        gridY: 15,
        width: 2,
        height: 1,
        targetRoomId: 'main_room',
        targetGridX: 10,
        targetGridY: 5,
      },
    ],
    spawnX: 10,
    spawnY: 14,
  },
  lower_room: {
    id: 'lower_room',
    name: 'Lower Room',
    // Matches lower_room.png, which is 320x240 at 16px per cell.
    width: 20,
    height: 15,
    image: '/sprites/lower_room.png',
    // Seed only: overridden by server/data/lower_room.json once that room is saved.
    collision: makeCollision(20, 15),
    doors: [
      {
        id: 'dream_gate', gridX: 9, gridY: 10, width: 1, height: 1,
        targetRoomId: FIRST_DREAM, targetGridX: 10, targetGridY: 10,
      },
      {
        id: 'door_home',
        // A 1x2 threshold, on cells (13,6) and (13,7).
        gridX: 13,
        gridY: 6,
        width: 1,
        height: 2,
        targetRoomId: 'main_room',
        // Step back out in front of the doorway you came through.
        targetGridX: 13,
        targetGridY: 7,
      },
    ],
    spawnX: 12,
    spawnY: 7,
    // Enter the lower room looking back towards the stairs you came down.
    facing: 'left',
  },
};

export const STARTING_ROOM = 'main_room';

/** The door whose footprint covers this cell, or null. */
export function doorAtCell(room: RoomDef, cx: number, cy: number): Door | null {
  for (const door of room.doors) {
    if (
      cx >= door.gridX && cx < door.gridX + door.width
      && cy >= door.gridY && cy < door.gridY + door.height
    ) {
      return door;
    }
  }
  return null;
}
