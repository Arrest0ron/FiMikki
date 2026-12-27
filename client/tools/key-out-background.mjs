/**
 * Keys out a flat matte colour from a sprite sheet, producing a transparent PNG.
 *
 * Sprites exported from tile tools often carry an opaque matte colour instead of
 * alpha. This makes that matte transparent so the sprite composites over the
 * room background.
 *
 * Usage:
 *   node tools/key-out-background.mjs <input.png> <output.png> [--color #008080] [--tolerance N] [--pad WxH] [--shift-down N]
 *
 * The colour is matched per channel with an optional tolerance, so
 * `--tolerance 0` (the default) is an exact match, which is what hard-edged
 * pixel art wants. A tolerance is only for art with anti-aliased edges, where
 * the matte bleeds into neighbouring pixels.
 *
 * With no --color the background is auto-detected as the most common colour,
 * which is right for sheets that are mostly background.
 *
 * `--pad WxH` grows each axis to at least that size with transparent fill,
 * anchored top-left, so it never crops art. Sheets cut into fixed-size cells have
 * to agree on their total size or the last cell overruns the texture, and exports
 * are frequently a pixel or two short of the grid.
 *
 * `--shift-down N` moves the art N pixels down inside its cells, for exports that
 * come in high. A strip is drawn cell by cell, so an export whose character sits a
 * pixel or two above the rest of the cast makes the sprite jump when that animation
 * takes over, and no amount of padding fixes it because the offset is inside the
 * cell rather than after it. The bottom is dropped to keep the sheet the size the
 * cell grid needs, so N must be smaller than the image height.
 */
import sharp from 'sharp';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    color: { type: 'string' },
    tolerance: { type: 'string', default: '0' },
    pad: { type: 'string' },
    'shift-down': { type: 'string' },
  },
});

const [input, output] = positionals;

if (!input || !output) {
  console.error(
    'usage: node tools/key-out-background.mjs <input.png> <output.png> [--color #008080] [--tolerance N] [--pad WxH]'
  );
  process.exit(1);
}

const tolerance = Number(values.tolerance ?? 0);
if (!Number.isFinite(tolerance) || tolerance < 0) {
  console.error(`invalid --tolerance: ${values.tolerance}`);
  process.exit(1);
}

let padTo = null;
if (values.pad) {
  const m = /^(\d+)x(\d+)$/.exec(values.pad);
  if (!m) {
    console.error(`--pad must be WxH, got: ${values.pad}`);
    process.exit(1);
  }
  padTo = { width: Number(m[1]), height: Number(m[2]) };
}

const { data, info } = await sharp(input)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const { width, height, channels } = info;
const total = width * height;

let bg;
if (values.color) {
  const hex = values.color.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) {
    console.error(`--color must be #rrggbb, got ${values.color}`);
    process.exit(1);
  }
  bg = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
} else {
  const counts = new Map();
  for (let i = 0; i < total; i++) {
    const o = i * channels;
    const k = (data[o] << 16) | (data[o + 1] << 8) | data[o + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const [k, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  bg = [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  console.log(
    `auto-detected matte rgb(${bg.join(',')}) covering ${((n / total) * 100).toFixed(1)}% of the image`
  );
}

const distance = (r, g, b) =>
  Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]));

let keyed = 0;
// Off-matte colours that only matched because of the tolerance. On hard-edged
// art these are genuine sprite colours, so punching them out would put holes in
// the character; on anti-aliased art they are edge bleed that should go.
const ambiguous = new Map();

for (let i = 0; i < total; i++) {
  const o = i * channels;
  const r = data[o];
  const g = data[o + 1];
  const b = data[o + 2];
  const exact = r === bg[0] && g === bg[1] && b === bg[2];
  const matched = distance(r, g, b) <= tolerance;

  if (exact) {
    keyed++;
    data[o + 3] = 0;
  } else if (matched) {
    ambiguous.set(`${r},${g},${b}`, (ambiguous.get(`${r},${g},${b}`) || 0) + 1);
    data[o + 3] = 0;
  } else {
    data[o + 3] = 255;
  }
}

let image = sharp(Buffer.from(data), { raw: { width, height, channels } });

const shiftDown = Number(values['shift-down'] ?? 0);
if (!Number.isFinite(shiftDown) || shiftDown < 0 || shiftDown >= height) {
  console.error(
    `--shift-down must be 0 or a number of pixels below the image height (${height}), ` +
      `got: ${values['shift-down']}`
  );
  process.exit(1);
}
if (shiftDown > 0) {
  // The top N rows are dropped and re-added above the art, which moves everything
  // down by exactly N and leaves the image the same size.
  //
  // Done as its own buffer rather than one chained pipeline: sharp runs extend
  // before extract, so chaining them would pad first and then cut the padded
  // image down, taking the bottom of the art with it.
  const shifted = await image
    .extract({ left: 0, top: 0, width, height: height - shiftDown })
    .extend({ top: shiftDown, left: 0, bottom: 0, right: 0, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  image = sharp(shifted);
  console.log(`shifted art down ${shiftDown}px within its cells`);
}

if (padTo) {
  // Each axis is handled on its own. Growing is always safe, but shrinking could
  // cut art in half, so an axis that is already at or over the target is left
  // alone and reported instead. Extra fully transparent margin is harmless:
  // the renderer cuts fixed-size cells from the top-left, so trailing padding is
  // simply never sampled.
  const growW = Math.max(0, padTo.width - width);
  const growH = Math.max(0, padTo.height - height);
  if (growW !== padTo.width - width) {
    console.log(`width ${width} >= target ${padTo.width}, left as-is (trailing margin is unused)`);
  }
  if (growH !== padTo.height - height) {
    console.log(`height ${height} >= target ${padTo.height}, left as-is`);
  }
  if (growW || growH) {
    image = image.extend({
      top: 0,
      left: 0,
      bottom: growH,
      right: growW,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
    console.log(
      `padded ${width}x${height} -> ${width + growW}x${height + growH} (transparent)`
    );
  }
}

await image
  .png({ compressionLevel: 9 })
  .toFile(output);

console.log(
  `keyed ${keyed}px of ${total} (${((keyed / total) * 100).toFixed(1)}%) -> ${output}`
);

if (ambiguous.size > 0) {
  console.log(
    `\n${ambiguous.size} colour(s) were matched only by the tolerance, not an exact matte hit:`
  );
  [...ambiguous.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .forEach(([k, n]) => console.log(`  rgb(${k})  ${n}px`));
  if (tolerance === 0) console.log('(not reachable at tolerance 0)');
} else {
  console.log('no off-matte pixels were touched, so the matte was keyed exactly');
}
