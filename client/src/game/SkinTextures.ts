import { Assets, Rectangle, Texture } from 'pixi.js';
import type { Direction, SkinId } from '@fimikki/shared';
import { expectedSize, playedRows, skinSheets, type SheetSpec } from '../sheets.js';

async function loadSheet(spec: SheetSpec) {
  const texture = await Assets.load<Texture>(`/sprites/${spec.file}.png`);
  const size = expectedSize(spec);
  if (texture.width !== size.width || texture.height !== size.height) {
    throw new Error(`Invalid sheet ${spec.file}, expected ${size.width}x${size.height}`);
  }
  return texture;
}

function frame(texture: Texture, spec: SheetSpec, col: number, row: number) {
  const { cellW, cellH } = spec;
  return new Texture(texture.baseTexture, new Rectangle(col * cellW, row * cellH, cellW, cellH));
}

export async function loadSkin(id: SkinId, load = loadSheet) {
  const sheets = skinSheets(id);
  async function strip(spec: SheetSpec) {
    try {
      const texture = await load(spec);
      return Array.from({ length: playedRows(spec) }, (_, row) => frame(texture, spec, 0, row));
    } catch (error) {
      console.warn('Animation unavailable', spec.file, error);
      return [];
    }
  }

  const [walkSheet, up, right, down, pinch, sleep] = await Promise.all([
    load(sheets.walk), strip(sheets.sit_up), strip(sheets.sit_right),
    strip(sheets.sit_down), strip(sheets.pinch), strip(sheets.sleep),
  ]);
  const sit = { up, right, down, left: right };
  function facing(dir: Direction, row: number) {
    const walk = Array.from({ length: sheets.walk.cols }, (_, col) =>
      frame(walkSheet, sheets.walk, col, row));
    return { idle: walk[1], walk, sit: sit[dir], sitMirror: dir === 'left', pinch, sleep };
  }
  return {
    up: facing('up', 0), right: facing('right', 1),
    down: facing('down', 2), left: facing('left', 3),
  };
}

export type SkinTextures = Awaited<ReturnType<typeof loadSkin>>;
