#!/usr/bin/env node
/**
 * Copies a room layout in and out as plain JSON, for backup and for moving a map
 * between machines.
 *
 * The saves live in `server/data/`, which is gitignored, so version control is
 * deliberately not the backup story. That leaves a hand-editable file with no
 * other way in or out, which is a bad place to be: the answer is always "open a
 * text editor", and on a server running somewhere else it is not even that.
 *
 *   node server/tools/room-layout.mjs list
 *   node server/tools/room-layout.mjs export main_room
 *   node server/tools/room-layout.mjs export main_room > main_room.json
 *   node server/tools/room-layout.mjs export main_room --out backup.json
 *   node server/tools/room-layout.mjs import main_room --from backup.json
 *   type backup.json | node server/tools/room-layout.mjs import main_room --from -
 *
 * `export` prints the file exactly as it sits on disk, even if the server would
 * currently refuse to load it. That is the point of a backup: getting your bytes
 * out has to work on the day the file is broken. It warns loudly when that
 * happens rather than silently handing over something useless.
 *
 * `import` runs the same validation the server does at boot and refuses rather
 * than repairing, so a file that is nearly right cannot quietly change the map.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOMS } from '@fimikki/shared';

const here = dirname(fileURLToPath(import.meta.url));
const distEntry = resolve(here, '..', 'dist', 'persistence.js');
const roomIds = Object.keys(ROOMS);

if (!existsSync(distEntry)) {
  console.error('room-layout: server is not built yet; run `npm run build -w @fimikki/server` first');
  process.exit(1);
}

// Imported from the build, not from src, so this runs without a compile step and
// validation can never disagree with what the server does at boot.
const { exportRoom, importRoom, DATA_DIR, savePathFor } = await import(pathToFileURL(distEntry));

const argv = process.argv.slice(2);
const command = argv[0];

function fail(message) {
  console.error(`room-layout: ${message}`);
  process.exit(1);
}

function flag(name) {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : argv[i + 1] ?? null;
}

switch (command) {
  case 'list': {
    console.log(`data directory: ${DATA_DIR}\n`);
    for (const id of roomIds) {
      const path = savePathFor(id);
      if (!existsSync(path)) {
        console.log(`  ${id.padEnd(12)} no save (room starts blank)`);
        continue;
      }
      const { valid, problems } = exportRoom(id);
      console.log(
        `  ${id.padEnd(12)} ${path}` +
          (valid ? '' : `  WARNING: server would refuse this: ${problems.join('; ')}`)
      );
    }
    break;
  }

  case 'export': {
    const id = argv[1];
    if (!id) fail('usage: room-layout.mjs export <roomId> [--out file]');
    if (!ROOMS[id]) fail(`unknown room "${id}"; try one of ${roomIds.join(', ')}`);

    const result = exportRoom(id);
    if (!result) fail(`room "${id}" has never been saved, so there is nothing to export`);

    if (!result.valid) {
      console.error(
        `room-layout: WARNING, ${savePathFor(id)} would not load: ${result.problems.join('; ')}`
      );
      console.error('room-layout: exporting it anyway, since that is the only copy.');
    }

    const out = flag('out');
    if (out) {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      writeFileSync(out, result.json, 'utf8');
      console.error(`room-layout: wrote ${out}`);
    } else {
      process.stdout.write(result.json);
    }
    break;
  }

  case 'import': {
    const id = argv[1];
    if (!id) fail('usage: room-layout.mjs import <roomId> --from <file|->');
    if (!ROOMS[id]) fail(`unknown room "${id}"; try one of ${roomIds.join(', ')}`);

    const from = flag('from');
    if (!from) fail('pass --from <file>, or --from - to read stdin');

    let json;
    try {
      json = from === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(from), 'utf8');
    } catch (err) {
      fail(`could not read ${from === '-' ? 'stdin' : from}: ${err.message}`);
    }

    const result = importRoom(id, json);
    if (!result.ok) {
      console.error(`room-layout: refused, ${savePathFor(id)} was left untouched:`);
      for (const p of result.problems) console.error(`  - ${p}`);
      process.exit(1);
    }
    console.error(
      `room-layout: imported ${from} into ${savePathFor(id)}. ` +
        'Restart the server to load it; the running server does not watch for changes.'
    );
    break;
  }

  default:
    console.error(`usage: room-layout.mjs <list|export|import> [args]

  list                     every room, and whether it has a save
  export <room> [--out f]  print a room's save, or write it to a file
  import <room> --from f   validate a save and install it (- reads stdin)

rooms: ${roomIds.join(', ')}`);
    process.exit(command ? 1 : 0);
}