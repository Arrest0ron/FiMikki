import type { RoomDef, Door } from './types.js';
import { BASE_MAPS } from './tileCatalog.js';
import { makeCollision, BLOCKED, OPEN } from './collision.js';

// Version the address as well as the algorithm. Left then right and right
// then left converge. Either path can be retraced via the two lower gates.
export const FIRST_DREAM = 'dream_v1_1_0';
const address = (depth: number, lane: number) => 'dream_v1_' + depth + '_' + lane;

export function dreamRandom(seed: number) {
  let n = seed;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

const titles = [
  'The Waiting Room', 'Night Platform', 'Rose Arcade', 'The Spare Landing',
  'Suspended Courtyard', 'Unfinished Station', 'Corridor of Tides', 'The Other Shore',
];

export function generateDream(id: string): RoomDef | undefined {
  const match = /^dream_v1_([1-9]\d{0,14})_(0|[1-9]\d{0,14})$/.exec(id);
  if (!match) return;
  const depth = Number(match[1]), lane = Number(match[2]);
  if (lane >= depth) return;
  const seed = [...id].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const random = dreamRandom(seed);
  const width = 20, height = 15;
  const collision = makeCollision(width, height, BLOCKED);
  const baseTiles = Array.from({ length: height }, () => Array<string>(width).fill(''));
  const { main_room: home, lower_room: pink, balcony } = BASE_MAPS;
  const materials = [home[10][6], balcony[13][8], pink[11][6]];
  const theme = (depth - 1 + lane) % materials.length;
  const floor = materials[theme];
  const trim = [home[5][6], balcony[11][8], pink[3][6]][theme];
  const oddity = Math.min(1, (depth - 1) / 24);
  const style = depth === 1 ? 0 : Math.floor(random() * 4);
  // Routes run along a central spine and two horizontal crossings. Islands,
  // channels and courtyards are carved only outside those guaranteed paths.
  for (let y = 5; y <= 12; y++) {
    for (let x = 2; x <= 17; x++) {
      const dx = Math.min(x, 19 - x);
      const path = y === 6 || y === 12 || dx >= 9 || x === 4 || x === 15;
      const gap = [
        dx < 3 && (y === 5 || y >= 11),
        dx >= 5 && dx <= 7 && y >= 8 && y <= 10,
        dx <= 3 || (dx >= 6 && dx <= 8 && y === 9),
        y === 8 || y === 10 || dx === 6,
      ][style];
      if (!path && gap) continue;
      collision[y][x] = OPEN;
      const accent = y === 5 || (theme !== 1 && (dx === 2 || y === 12));
      baseTiles[y][x] = accent ? trim : floor;
      if (!path && random() < oddity * 0.35)
        baseTiles[y][x] = materials[Math.floor(random() * materials.length)];
    }
  }
  // Reassemble the whole rug from adjacent cells rather than repeating an
  // edge fragment. A familiar detail ties the first landing back to home.
  if (style === 0 && theme !== 1) {
    for (let y = 7; y <= 10; y++) {
      for (let x = 8; x <= 11; x++) {
        baseTiles[y][x] = theme === 0 ? home[y][x] : pink[y][x];
      }
    }
  }
  const doors: Door[] = [];
  function gate(name: string, x: number, y: number, targetRoomId: string) {
    doors.push({ id: name, gridX: x, gridY: y, width: 1, height: 1,
      targetRoomId, targetGridX: 10, targetGridY: 10 });
  }
  gate('deeper_left', 4, 6, address(depth + 1, lane));
  gate('deeper_right', 15, 6, address(depth + 1, lane + 1));
  if (depth === 1) {
    gate('wake', 10, 12, 'lower_room');
    doors[2].targetGridX = 9;
    doors[2].targetGridY = 11;
  } else {
    if (lane > 0) gate('return_left', 6, 12, address(depth - 1, lane - 1));
    if (lane < depth - 1) gate('return_right', 13, 12, address(depth - 1, lane));
  }
  return {
    id, width, height, collision, baseTiles, doors, depth,
    dream: { seed, lane, theme, oddity },
    name: depth === 1 ? titles[0] : titles[1 + seed % (titles.length - 1)],
    spawnX: 10, spawnY: 10, facing: 'up',
  };
}
