import { DEFAULT_SKIN, SKINS, SKIN_IDS, type SkinId } from '@fimikki/shared';

/** A declared sheet: a `cols` x `rows` grid of `cellW` x `cellH` cells. */
export interface SheetSpec {
  /** Relative PNG path under `public/sprites`, without the extension. */
  file: string;
  cellW: number;
  cellH: number;
  /** Cells across. 1 for a vertical strip. */
  cols: number;
  /** Cells down. */
  rows: number;
  /**
   * Trailing rows the renderer never draws, which must be fully transparent.
   *
   * Spare canvas is fine; a frame you do not know about is not, because the
   * renderer will happily play it.
   */
  blankTailRows: number;
}

// Every playable skin uses the same frame layout and timing. Walk rows run
// up, right, down, left. The middle walk column is also the idle frame.
const walk = { cellW: 24, cellH: 32, cols: 3, rows: 4, blankTailRows: 0 };
const strip = { ...walk, cols: 1 };
const sit = { ...strip, cellW: 22 };

export function skinSheets(id: SkinId) {
  const files = SKINS[id];
  return {
    walk: { ...walk, file: files.walk },
    sit_up: { ...sit, file: files.sit_up },
    sit_right: { ...sit, file: files.sit_right },
    sit_down: { ...sit, file: files.sit_down },
    pinch: { ...strip, file: files.pinch, blankTailRows: 1 },
    sleep: { ...strip, file: files.sleep },
  } satisfies Record<string, SheetSpec>;
}

export const NPC_WALK_SHEET = { ...walk, file: 'zoo_esiheyayou' };
export const SHEETS = { ...skinSheets(DEFAULT_SKIN), npc_walk: NPC_WALK_SHEET };
export const ALL_SHEETS: Record<string, SheetSpec> = { npc_walk: NPC_WALK_SHEET };
for (const id of SKIN_IDS) {
  for (const [action, sheet] of Object.entries(skinSheets(id))) {
    ALL_SHEETS[`${id}/${action}`] = sheet;
  }
}

/** Frames the renderer actually plays, i.e. the cells that are not spare canvas. */
export function playedRows(spec: SheetSpec): number {
  return spec.rows - spec.blankTailRows;
}

/** The PNG size a sheet's own declaration implies. */
export function expectedSize(spec: SheetSpec): { width: number; height: number } {
  return { width: spec.cellW * spec.cols, height: spec.cellH * spec.rows };
}

/**
 * Checks a sheet against its declaration. Returns problems, empty when fine.
 *
 * Takes the measured size and per-cell opaque pixel counts as arguments rather
 * than reading the file itself, so this stays pure: the test does the image
 * decoding, this does the reasoning, and the reasoning is unit testable on its own.
 *
 * `cellOpaque` is row-major, `cols` wide, so `cellOpaque[row * cols + col]`.
 */
export function verifySheet(
  spec: SheetSpec,
  actual: { width: number; height: number },
  cellOpaque: number[],
): string[] {
  const problems: string[] = [];
  const { width, height } = expectedSize(spec);

  if (spec.cellW % 2 !== 0) {
    problems.push(
      `cell width ${spec.cellW} is odd; anchor 0.5 would land the texel grid off ` +
        `the pixel grid and linear sampling would blur every frame`,
    );
  }
  if (spec.cellH % 2 !== 0) {
    problems.push(`cell height ${spec.cellH} is odd, which has the same effect`);
  }
  if (actual.width !== width || actual.height !== height) {
    problems.push(
      `png is ${actual.width}x${actual.height}, declaration implies ${width}x${height} ` +
        `(cellW*cols x cellH*rows)`,
    );
  }
  if (spec.blankTailRows > spec.rows) {
    problems.push(`blankTailRows ${spec.blankTailRows} exceeds rows ${spec.rows}`);
  }

  const cells = spec.cols * spec.rows;
  if (cellOpaque.length !== cells) {
    problems.push(`expected ${cells} cell counts, got ${cellOpaque.length}`);
    return problems;
  }

  const firstBlank = spec.rows - spec.blankTailRows;
  for (let row = 0; row < spec.rows; row++) {
    for (let col = 0; col < spec.cols; col++) {
      const opaque = cellOpaque[row * spec.cols + col];
      const where = `cell ${col},${row}`;
      if (row >= firstBlank) {
        if (opaque > 0) {
          problems.push(
            `${where} is declared spare canvas but has ${opaque} opaque pixels; ` +
              `either it is a real frame that needs playing, or it is dirt`,
          );
        }
      } else if (opaque === 0) {
        problems.push(
          `${where} is a played frame but is fully transparent, which would ` +
            `blank the sprite for that frame`,
        );
      }
    }
  }

  return problems;
}