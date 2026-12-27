import sharp from 'sharp';
import { GifReader } from 'omggif';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, 'client', 'src', 'sprites_imported');
const OUT = path.join(__dirname, 'client', 'public', 'sprites');

function isGreen(r, g, b) {
  return g > 100 && g > r * 1.3 && g > b * 1.3;
}

async function convertGifToPng(gifPath, outBasePath) {
  const buf = fs.readFileSync(gifPath);
  const reader = new GifReader(buf);
  const frameCount = reader.numFrames();
  const width = reader.width;
  const height = reader.height;

  console.log(`  ${path.basename(gifPath)}: ${frameCount} frame(s), ${width}x${height}`);

  const frames = [];

  for (let i = 0; i < frameCount; i++) {
    const pixels = new Uint8Array(width * height * 4);
    reader.decodeAndBlitFrameRGBA(i, pixels);

    for (let p = 0; p < width * height; p++) {
      const r = pixels[p * 4];
      const g = pixels[p * 4 + 1];
      const b = pixels[p * 4 + 2];
      if (isGreen(r, g, b)) {
        pixels[p * 4 + 3] = 0;
      }
    }

    const framePath = outBasePath.replace('.png', `_f${i}.png`);
    await sharp(Buffer.from(pixels), { raw: { width, height, channels: 4 } })
      .png()
      .toFile(framePath);
    frames.push({ path: framePath, width, height });
    console.log(`    frame ${i} -> ${path.basename(framePath)}`);
  }

  return frames;
}

async function stitchFramesToSheet(frames, outPngPath) {
  if (frames.length === 0) return;
  const fw = frames[0].width;
  const fh = frames[0].height;
  const cols = frames.length;
  const sheetW = fw * cols;
  const sheetH = fh;

  const composite = [];
  for (let i = 0; i < frames.length; i++) {
    const img = sharp(frames[i].path);
    composite.push({ input: await img.toBuffer(), left: i * fw, top: 0 });
  }

  const base = sharp({ create: { width: sheetW, height: sheetH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  await base.composite(composite).png().toFile(outPngPath);

  const pixiFrames = {};
  for (let i = 0; i < frames.length; i++) {
    pixiFrames[`frame_${i}`] = {
      frame: { x: i * fw, y: 0, w: fw, h: fh },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: fw, h: fh },
      sourceSize: { w: fw, h: fh },
    };
  }

  return {
    image: path.basename(outPngPath),
    format: 'RGBA8888',
    size: { w: sheetW, h: sheetH },
    scale: 1,
    frames: pixiFrames,
  };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  const dirs = ['south', 'east', 'north', 'west'];

  console.log('Converting walking GIFs...');
  for (const d of dirs) {
    const src = path.join(SRC, `Idle_v3_walking_${d}.gif`);
    const outSheet = path.join(OUT, `walk_${d}.png`);
    const outJson = path.join(OUT, `walk_${d}.json`);

    const frames = await convertGifToPng(src, path.join(OUT, `_tmp_walk_${d}_f%d.png`));
    const meta = await stitchFramesToSheet(frames, outSheet);
    meta.image = `walk_${d}.png`;
    fs.writeFileSync(outJson, JSON.stringify(meta, null, 2));
    console.log(`    -> walk_${d}.png + walk_${d}.json`);

    for (const f of frames) fs.unlinkSync(f.path);
  }

  console.log('Converting idle spritesheet...');
  const srcMeta = JSON.parse(fs.readFileSync(path.join(SRC, 'small_2D_pixel_art_RPG_c-Idle.json'), 'utf-8'));
  const srcPng = path.join(SRC, 'small_2D_pixel_art_RPG_c-Idle.png');
  const sheetW = srcMeta.spritesheet.sheet_size.width;
  const sheetH = srcMeta.spritesheet.sheet_size.height;
  const cellW = srcMeta.spritesheet.cell_size.width;
  const cellH = srcMeta.spritesheet.cell_size.height;
  const directions = srcMeta.spritesheet.rows[0].directions;

  const pixiFrames = {};
  for (let i = 0; i < directions.length; i++) {
    const name = `idle_${directions[i].replace('-', '_')}`;
    pixiFrames[name] = {
      frame: { x: i * cellW, y: 0, w: cellW, h: cellH },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: cellW, h: cellH },
      sourceSize: { w: cellW, h: cellH },
    };
  }

  const idleMeta = {
    image: 'idle.png',
    format: 'RGBA8888',
    size: { w: sheetW, h: sheetH },
    scale: 1,
    frames: pixiFrames,
  };

  await sharp(srcPng).png().toFile(path.join(OUT, 'idle.png'));
  fs.writeFileSync(path.join(OUT, 'idle.json'), JSON.stringify(idleMeta, null, 2));
  console.log('    -> idle.png + idle.json');

  console.log('Done!');
}

main().catch(console.error);
