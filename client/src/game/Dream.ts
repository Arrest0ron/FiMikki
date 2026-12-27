import type { Graphics } from 'pixi.js';
import { dreamRandom, MAP_CELL, type Door, type RoomDef } from '@fimikki/shared';

// The scenery sits behind the editable floor. Seed it independently so a new
// window or star can never move a door or alter a saved tile.
const palettes = [
  [0x100f27, 0x26234a, 0x513a6d, 0xb56882, 0xffc28a, 0xffedc4],
  [0x061527, 0x122747, 0x235875, 0x47899b, 0x88e2cb, 0xe9ffdc],
  [0x230f2e, 0x4c1c51, 0x892d65, 0xe56882, 0xffb3a5, 0xfff0cc],
];

export function drawSky(g: Graphics, room: RoomDef) {
  g.clear();
  if (!room.dream) return;
  const { seed, theme, oddity } = room.dream;
  const random = dreamRandom(seed ^ 0x5942);
  const p = palettes[theme];
  const rect = (x: number, y: number, w: number, h: number, color: number, alpha = 1) =>
    g.beginFill(color, alpha).drawRect(x, y, w, h).endFill();
  rect(0, 0, 320, 240, p[0]);
  for (let i = 1; i < 5; i++) rect(0, 12 + i * 13, 320, 72 - i * 13, p[i]);
  for (let i = 0; i < 95; i++) {
    const x = Math.floor(random() * 320), y = Math.floor(random() * 57);
    rect(x, y, 1, 1, p[5], 0.3 + random() * 0.7);
    if (i % 15 === 0) {
      rect(x - 1, y, 3, 1, p[5], 0.45);
      rect(x, y - 2, 1, 5, p[5], 0.45);
    }
  }
  // Raster discs keep the moon on the same pixel grid as the character.
  for (let i = 0; i <= Math.floor(oddity * 5); i++) {
    const x = i ? 22 + Math.floor(random() * 275) : 120 + seed % 80;
    const y = i ? 14 + Math.floor(random() * 44) : 39;
    const r = i ? 4 + Math.floor(random() * 8) : 18;
    for (let dy = -r; dy <= r; dy++) {
      const w = Math.round(Math.sqrt(r * r - dy * dy));
      rect(x - w, y + dy, w * 2 + 1, 1, dy > r / 3 ? p[4] : p[5]);
    }
  }
  for (let i = 0; i < 18; i++) {
    rect(Math.floor(random() * 300), 29 + Math.floor(random() * 36),
      8 + Math.floor(random() * 44), i % 3 + 1, p[3], 0.7);
  }
  for (let row = 0; row < 2; row++) {
    for (let x = 0; x < 320;) {
      const w = 6 + Math.floor(random() * 17);
      const top = 43 + row * 13 + Math.floor(random() * 24);
      rect(x, top, w, 90 - top, p[1 - row]);
      if (random() > 0.6) rect(x + 2, top - 7, 1, 7, p[1 - row]);
      for (let y = top + 3; y < 82; y += 5) {
        for (let j = 2; j < w - 2; j += 4) {
          if (random() > 0.68) rect(x + j, y, 2, 2, p[4], row ? 0.9 : 0.45);
        }
      }
      if (random() < oddity) rect(x, 0, w - 1, Math.floor((90 - top) * oddity), p[0]);
      x += w;
    }
  }
  for (let i = 0; i < 200; i++) {
    const y = 90 + Math.floor(random() * 150);
    rect(Math.floor(random() * 320), y, 1 + Math.floor(random() * 14), 1, p[i % 5], 0.28);
  }
  // Light from the moon breaks up on the water below the island.
  const moonX = 120 + seed % 80;
  for (let i = 0; i < 32; i++) {
    rect(moonX - 18 + Math.floor(random() * 32), 216 + Math.floor(random() * 24),
      2 + Math.floor(random() * 13), 1, p[i % 2 + 3], 0.5);
  }
  room.baseTiles?.forEach((row, y) => row.forEach((tile, x) => {
    if (!tile || room.baseTiles?.[y + 1]?.[x]) return;
    rect(x * 16, (y + 1) * 16, 16, 6, p[1]);
    rect(x * 16, (y + 1) * 16, 16, 1, p[4]);
  }));
}

export function drawPortal(g: Graphics, door: Door) {
  const x = door.gridX * MAP_CELL, y = door.gridY * MAP_CELL;
  const deeper = door.id.startsWith('deeper') || door.id === 'dream_gate';
  const color = deeper ? 0x92ffe9 : 0xffc58a;
  const block = (dx: number, dy: number, w: number, h: number, c: number, a = 1) =>
    g.beginFill(c, a).drawRect(x + dx, y + dy, w, h).endFill();
  block(-3, -17, 22, 33, color, 0.13);
  block(0, -14, 16, 30, 0x100d22);
  block(0, -14, 16, 2, color);
  block(0, -12, 2, 28, color);
  block(14, -12, 2, 28, color);
  block(0, 14, 16, 2, color);
  block(2, 16, 12, 3, color, 0.35);
  block(4, 19, 8, 2, color, 0.18);
  for (let i = 0; i < 4; i++) {
    block(7 - i, deeper ? i - 3 : 3 - i, 2, 1, color);
    block(7 + i, deeper ? i - 3 : 3 - i, 2, 1, color);
  }
}
