/**
 * Imports a new character animation sheet: keys the matte out of it and reports
 * the frame geometry, so wiring it into `Player.ts` is transcription rather than
 * arithmetic.
 *
 * Adding an animation otherwise takes four separate steps, two of which involve
 * reading pixel dimensions off a file by hand and working out the division:
 *
 *   1. copy the export out of sprites_imported and into public/sprites
 *   2. key out the matte
 *   3. work out the cell size and frame count from the sheet dimensions
 *   4. paste the right constants into the renderer
 *
 * Steps 3 and 4 are the ones that go wrong quietly: a sheet whose height is not a
 * whole number of cells still loads, it just silently renders the wrong art,
 * because the last cell reads past the end of the texture.
 *
 * Usage:
 *   node tools/import-animation.mjs <source.png> [--cell WxH] [--color #008080]
 *                                  [--tolerance N] [--pad WxH] [--shift-down N] [--dry-run]
 *
 *   <source.png>  a PNG in src/sprites_imported
 *   --cell WxH    frame size. Required, because it is art knowledge rather than
 *                 something the file can tell us: a 128px strip could be four 32px
 *                 frames or eight 16px ones, and only the author knows which.
 *                 Omitted, the script prints the sheet size and the plausible
 *                 frame counts and exits without writing anything.
 *   --color       matte to key. Defaults to #008080, the matte these exports
 *                 carry. Omit it entirely to auto-detect the most common colour.
 *   --tolerance   per-channel slack for anti-aliased edges. Leave at 0 for
 *                 hard-edged pixel art; anything above it can punch holes in the
 *                 character, and the keying tool reports what it matched loosely.
 *   --pad WxH     grow the sheet to at least this size with transparent fill, for
 *                 exports that come up a pixel or two short of the grid.
 *   --shift-down  move the art N pixels down inside its cells, for exports that
 *                 come in above the rest of the cast and would otherwise make the
 *                 sprite jump when this animation takes over from another.
 *   --dry-run     print the geometry and the snippet, write nothing.
 *
 * The keying itself is left to tools/key-out-background.mjs rather than repeated
 * here, so there is one place that knows how a matte is removed.
 */
import sharp from 'sharp';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(clientRoot, 'src', 'sprites_imported');
const DEST = join(clientRoot, 'public', 'sprites');
const KEY_TOOL = join(clientRoot, 'tools', 'key-out-background.mjs');

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    cell: { type: 'string' },
    color: { type: 'string' },
    tolerance: { type: 'string' },
    pad: { type: 'string' },
    'shift-down': { type: 'string' },
    'dry-run': { type: 'boolean' },
  },
});

const [sourceArg] = positionals;

if (!sourceArg) {
  console.error(
    'usage: node tools/import-animation.mjs <source.png> [--cell WxH] [--color #008080]\n' +
      '                                [--tolerance N] [--pad WxH] [--shift-down N] [--dry-run]'
  );
  process.exit(1);
}

const destName = sourceArg.replaceAll('\\', '/');
if (!/^(?:skins\/[a-z0-9_-]+\/)?[^/\\:]+\.png$/i.test(destName)) {
  throw new Error('Expected file.png or skins/<id>/file.png');
}
const source = join(SRC, destName);
if (!existsSync(source)) {
  console.error(`no such source: ${sourceArg} (looked in src/sprites_imported)`);
  process.exit(1);
}

const dest = join(DEST, destName);

const { width, height } = await sharp(source).metadata();

/** Parses `WxH`, rejecting the shapes a typo actually produces. */
function parseSize(value, label) {
  const m = /^(\d+)x(\d+)$/.exec(value ?? '');
  if (!m) {
    console.error(`${label} must look like 23x32, got: ${value}`);
    process.exit(1);
  }
  return { w: Number(m[1]), h: Number(m[2]) };
}

/**
 * Frame counts the height divides into cleanly, so an omitted --cell gives
 * something actionable instead of just the raw height.
 */
function candidateFrames(total) {
  const out = [];
  for (let n = 2; n <= 16; n++) if (total % n === 0) out.push({ frames: n, cellH: total / n });
  return out;
}

if (!values.cell) {
  console.log(`${destName}  ${width}x${height}\n`);
  console.log('Pass --cell WxH to import it. Plausible frame counts for this height:');
  for (const c of candidateFrames(height)) {
    console.log(`  --cell ${width}x${c.cellH}   (${c.frames} frames)`);
  }
  console.log('\nNothing was written.');
  process.exit(0);
}

const cell = parseSize(values.cell, '--cell');

if (cell.h > height || cell.w > width) {
  console.error(
    `a ${cell.w}x${cell.h} cell does not fit in a ${width}x${height} sheet.\n` +
      'If the export is short, use --pad to grow it with transparent fill.'
  );
  process.exit(1);
}

// An export that falls short of the grid is what `--pad` exists for, so the grid is
// checked against the padded height rather than the export's. Checking the raw
// height made the flag useless for the case it was written for: 127 is one row short
// of four 32px cells, which is exactly the shortfall `--pad` rounds up.
const padHeight = /^(\d+)x(\d+)$/.exec(values.pad ?? '')?.[2];
const gridHeight = padHeight ? Math.max(height, Number(padHeight)) : height;

if (gridHeight % cell.h !== 0) {
  console.error(
    `height ${gridHeight} is not a whole number of ${cell.h}px cells (${(gridHeight / cell.h).toFixed(2)}).\n` +
      'The renderer cuts fixed-size cells from the top-left, so a partial trailing\n' +
      'cell would read past the end of the texture and show nothing. Use --pad to\n' +
      'round the sheet up, or a smaller --cell.'
  );
  process.exit(1);
}

const frames = gridHeight / cell.h;

// Keying runs before anything is measured, because the matte makes every
// measurement taken against the source useless: on an opaque sheet all 736
// pixels of a frame read as opaque whether or not the frame holds any art, so an
// empty frame is indistinguishable from a full one until the matte is gone.
//
// A dry run still keys, just to a temp file, so that the frame report is the one
// the real import would produce. Reading the destination instead would fail on a
// sheet that has never been imported, which is exactly the case worth previewing.
const temp = join(tmpdir(), `import-animation-${process.pid}.png`);
if (!values['dry-run']) mkdirSync(dirname(dest), { recursive: true });
const target = values['dry-run'] ? temp : dest;

const keyArgs = [KEY_TOOL, source, target];
if (values.color) keyArgs.push('--color', values.color);
if (values.tolerance) keyArgs.push('--tolerance', values.tolerance);
if (values.pad) keyArgs.push('--pad', values.pad);
if (values['shift-down']) keyArgs.push('--shift-down', values['shift-down']);

const keying = spawnSync(process.execPath, keyArgs, {
  stdio: values['dry-run'] ? 'pipe' : 'inherit',
});
if (keying.status !== 0) {
  process.stderr.write(keying.stderr ?? '');
  console.error('\nkeying failed, so nothing was published.');
  process.exit(keying.status ?? 1);
}

process.on('exit', () => {
  if (existsSync(temp)) rmSync(temp, { force: true });
});

const { data: raw, info } = await sharp(target).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const pWidth = info.width;
const pHeight = info.height;

// Every frame should hold some art. An empty one is spare canvas or a trimmed
// export: it will look like a dropped frame rather than a missing file.
const perFrame = [];
for (let i = 0; i < frames; i++) {
  let opaque = 0;
  for (let y = i * cell.h; y < (i + 1) * cell.h; y++) {
    for (let x = 0; x < cell.w; x++) {
      if (raw[(y * info.width + x) * info.channels + 3] > 0) opaque++;
    }
  }
  perFrame.push({ frame: i, opaque });
}
const empty = perFrame.filter((f) => f.opaque === 0);

console.log(`${destName}  ${width}x${height}`);
console.log(
  `  cell ${cell.w}x${cell.h}, ${frames} frame${frames === 1 ? '' : 's'}, ` +
    (cell.w === pWidth ? 'single column' : 'multi-column')
);
console.log(`  opaque px per frame: ${perFrame.map((f) => f.opaque).join(', ')}`);
if (empty.length) {
  console.log(
    `  WARNING: frame(s) ${empty.map((f) => f.frame).join(', ')} are entirely ` +
      'transparent. Check the cell height before using this.'
  );
}
if (cell.w % 2 === 1) {
  console.log(
    `  WARNING: cell width ${cell.w} is odd. The player sprite is anchored at 0.5, so an\n` +
      `  odd width puts the texel grid half a pixel off the pixel grid and linear\n` +
      `  sampling blurs every frame. Sheets are authored at 24 wide; an odd cell\n` +
      '  usually means the export was trimmed. Pad it with --pad 24x<H>.'
  );
}

if (values['dry-run']) {
  console.log('\n--dry-run: nothing was written.');
  printSnippet(destName, cell, frames);
  process.exit(0);
}

// Verified rather than assumed: the whole point of this script is that a keyed
// sheet is trustworthy, and a matte left in place shows up as a teal box over
// the room rather than as an error.
let residual = 0;
let transparent = 0;
const matte = values.color
  ? [0, 2, 4].map((i) => parseInt(values.color.replace('#', '').slice(i, i + 2), 16))
  : null;
for (let i = 0; i < info.width * info.height; i++) {
  const o = i * info.channels;
  if (raw[o + 3] === 0) {
    transparent++;
    continue;
  }
  if (
    matte &&
    Math.abs(raw[o] - matte[0]) <= 2 &&
    Math.abs(raw[o + 1] - matte[1]) <= 2 &&
    Math.abs(raw[o + 2] - matte[2]) <= 2
  ) {
    residual++;
  }
}

console.log(
  `  published ${destName}  ${pWidth}x${pHeight}, ` +
    `${transparent} transparent px` +
    (matte ? `, ${residual} residual matte` : '')
);
if (matte && residual > 0) {
  console.error(
    `\n${residual} pixel(s) still read as the matte. If they are genuine sprite\n` +
      'colours this is harmless, but check before trusting the sheet.'
  );
}

printSnippet(destName, cell, frames);

function printSnippet(name, { w, h }, count) {
  if (name.startsWith('skins/')) {
    console.log('Register the skin in shared/src/skins.ts and run npm run verify.');
    return;
  }
  const stem = basename(name, '.png');
  const ident = stem.replace(/[^a-z0-9]+(.)/gi, (_, c) => c.toUpperCase()).replace(/^./, (c) => c.toUpperCase());
  console.log(`\nAdd to src/game/Player.ts:`);
  console.log(`\nconst ${ident.toUpperCase()}_CELL_W = ${w};`);
  console.log(`const ${ident.toUpperCase()}_CELL_H = ${h};`);
  console.log(`const ${ident.toUpperCase()}_FRAMES = ${count};`);
  console.log(`\nawait Assets.load<Texture>('/sprites/${name}');`);
  console.log(`const base = BaseTexture.from('/sprites/${name}');`);
  console.log(`frames = Array.from({ length: ${ident.toUpperCase()}_FRAMES }, (_, i) =>`);
  console.log(`  new Texture(base, new Rectangle(0, i * ${ident.toUpperCase()}_CELL_H, ${ident.toUpperCase()}_CELL_W, ${ident.toUpperCase()}_CELL_H))`);
  console.log(`);`);
}