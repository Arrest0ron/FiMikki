/**
 * Copies new or updated art from `src/sprites_imported` to `public/sprites`.
 *
 * The game loads every texture from `/sprites/...`, which Vite serves out of
 * `public/`, so an edit in `sprites_imported` stays invisible until it is copied
 * across. Keeping the two directories in step by hand is how a re-drawn texture
 * ended up still being served from the stale copy.
 *
 * Two deliberate limits:
 *
 * - Only copies when the source is newer than the destination. Some art is
 *   post-processed on the public side (the player sheet has had its background
 *   keyed out), and blindly overwriting it with an older source would undo that.
 *   Pass --force to copy regardless.
 * - Never deletes. `public/sprites` legitimately holds art with no source here,
 *   such as bed.png, and a mirror in both directions would lose it.
 */

import { copyFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(clientRoot, 'src', 'sprites_imported');
const DEST = join(clientRoot, 'public', 'sprites');

/**
 * Source files that must not be published: one is a reference sheet the author
 * wants left alone, the other is a superseded player atlas superseded by
 * urotsuki_walking.png.
 */
const IGNORE = new Set([
  'all_furniture_dont_touch.png',
  'urotsuki.png',
]);

const force = process.argv.includes('--force');
const dryRun = process.argv.includes('--dry-run');

let copied = 0;
let skipped = 0;
let ignored = 0;

for (const entry of readdirSync(SRC, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.png')) continue;
  if (IGNORE.has(entry.name)) {
    console.log(`  skip (ignored)  ${entry.name}`);
    ignored++;
    continue;
  }

  const from = join(SRC, entry.name);
  const to = join(DEST, entry.name);

  let destTime = 0;
  try {
    destTime = statSync(to).mtimeMs;
  } catch {
    // Not published yet.
  }

  if (!force && destTime && statSync(from).mtimeMs <= destTime) {
    console.log(`  up to date      ${entry.name}`);
    skipped++;
    continue;
  }

  if (!dryRun) copyFileSync(from, to);
  console.log(`  ${destTime ? 'updated' : 'added   '}     ${basename(entry.name)}`);
  copied++;
}

console.log(
  `\n${dryRun ? 'would copy' : 'copied'} ${copied}, up to date ${skipped}, ignored ${ignored}` +
  (force ? '  (--force)' : '')
);
