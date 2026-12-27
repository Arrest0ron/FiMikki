/**
 * Converts the imported SFX WAVs to a web-friendly MP3 and drops the WAVs.
 *
 * The pack is 22050 Hz and effectively dual-mono (L-R sits about 20 dB below the
 * signal), so it is downmixed to mono at the source rate. No resampling is done:
 * upsampling to 44100 would only add size and artefacts.
 *
 * MP3 is chosen for guaranteed support in every browser, including old Safari,
 * which Opus and Ogg Vorbis lack. At this clip length the extra saving from
 * Opus is about 1 KB per file, which is not worth the compatibility risk.
 *
 * Usage: node tools/convert-sfx-to-mp3.mjs <audioDir>
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const audioDir = process.argv[2];
if (!audioDir) {
  console.error('usage: node tools/convert-sfx-to-mp3.mjs <audioDir>');
  process.exit(1);
}

const wavs = fs.readdirSync(audioDir).filter((f) => f.toLowerCase().endsWith('.wav'));

if (wavs.length === 0) {
  console.error(`no .wav files found in ${audioDir}`);
  process.exit(1);
}

let before = 0;
let after = 0;
let failed = 0;

for (const wav of wavs) {
  const src = path.join(audioDir, wav);
  const dest = path.join(audioDir, path.basename(wav, path.extname(wav)) + '.mp3');
  before += fs.statSync(src).size;
  try {
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', src,
      '-ac', '1',                       // dual-mono, safe to fold down
      '-c:a', 'libmp3lame', '-b:a', '64k',
      dest,
    ], { stdio: 'pipe' });
    after += fs.statSync(dest).size;
  } catch (e) {
    console.error(`  FAILED ${wav}: ${e.message.split('\n')[0]}`);
    failed++;
    continue;
  }
  fs.unlinkSync(src);
}

console.log(`converted ${wavs.length - failed}/${wavs.length} files`);
console.log(`${(before / 1048576).toFixed(1)} MB -> ${(after / 1024).toFixed(0)} KB (${(before / after).toFixed(0)}x smaller)`);

const leftover = fs.readdirSync(audioDir).filter((f) => f.toLowerCase().endsWith('.wav'));
console.log(leftover.length === 0 ? 'no wavs left behind' : `WARNING: ${leftover.length} wav(s) remain`);
if (failed) process.exit(1);
