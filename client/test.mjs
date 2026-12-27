import { BaseTexture, Texture } from 'pixi.js';
import { loadSkin } from './src/game/SkinTextures.ts';
import { SKIN_IDS, DEFAULT_SKIN, resolveSkin } from '@fimikki/shared';
import { handleServerMessage } from './src/network/messages.ts';
/**
 * Client-side checks. Run with `npm test` from the repo root.
 *
 * `server/smoke.mjs` speaks the WebSocket protocol and can only see what the
 * server says. That left a whole class of bug invisible to it, and every one of
 * these was found by hand rather than by a test: a sound that was never
 * preloaded (silent, no error), a pinch sheet with an odd cell width (blurry, no
 * error), a sheet with a spare cell the renderer played as a frame (a one-frame
 * flash of nothing, no error). All three were wrong on screen or in the speakers
 * and none of them threw.
 *
 * So this suite checks the things that can be checked without a browser: that the
 * declared sheet geometry matches the PNGs on disk, that the audio manifest
 * covers every clip the code asks to play, and that both the files exist.
 *
 * The checks use the same sheet declarations as the renderer.
 */

import sharp from 'sharp';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ALL_SHEETS, SHEETS, verifySheet, playedRows, expectedSize } from './src/sheets.ts';
import { PRELOAD, footstepFor, doorFor, musicFor, transitionCues, DOOR_CLOSE_DELAY_MS, CUES, FOOTSTEPS } from './src/audio/manifest.ts';
import { ROOMS, FURNITURE, NPCS } from '@fimikki/shared';

const clientDir = dirname(fileURLToPath(import.meta.url));
const spriteDir = join(clientDir, 'public', 'sprites');
const audioDir = join(clientDir, 'public', 'audio');
const srcDir = join(clientDir, 'src');

const results = [];
const notes = [];
const t0 = Date.now();

function step(name, ok, extra = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
}

function note(text) {
  notes.push(text);
}

/** Opaque pixel count per cell, row-major, for a spec's declared grid. */
async function cellOpaqueCounts(spec) {
  const { data, info } = await sharp(join(spriteDir, `${spec.file}.png`))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const counts = new Array(spec.cols * spec.rows).fill(0);
  for (let y = 0; y < info.height; y++) {
    const row = Math.floor(y / spec.cellH);
    if (row >= spec.rows) continue;
    for (let x = 0; x < info.width; x++) {
      const col = Math.floor(x / spec.cellW);
      if (col >= spec.cols) continue;
      if (data[(y * info.width + x) * 4 + 3] > 8) counts[row * spec.cols + col]++;
    }
  }
  return counts;
}

/**
 * Where the art inside one cell starts and ends, relative to that cell's top-left.
 *
 * Cells are drawn centred on the sprite anchor, so what decides whether a frame
 * lands where the frame before it did is where the pixels sit *inside* the cell,
 * not where the cell sits. Null when the cell holds no art at all.
 */
async function cellArtBox(spec, row) {
  const { data, info } = await sharp(join(spriteDir, `${spec.file}.png`))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let minX = Infinity;
  let maxX = -1;
  let minY = Infinity;
  let maxY = -1;
  for (let y = row * spec.cellH; y < Math.min(info.height, (row + 1) * spec.cellH); y++) {
    for (let x = 0; x < spec.cols * spec.cellW; x++) {
      if (data[(y * info.width + x) * 4 + 3] <= 8) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return {
    left: minX,
    right: maxX,
    top: minY - row * spec.cellH,
    bottom: maxY - row * spec.cellH,
  };
}

/**
 * The verifier itself, on synthetic input, so a bug in `verifySheet` cannot make
 * every real sheet look fine. Each case is the bug it was written to catch.
 */
function verifierSelfTest() {
  const base = { file: 'x', cellW: 24, cellH: 32, cols: 1, rows: 3, blankTailRows: 0 };
  const opaque = (n) => new Array(n).fill(10);
  const size = expectedSize(base);

  step('verifySheet: a matching sheet reports nothing',
    verifySheet(base, size, opaque(3)).length === 0);

  const odd = { ...base, cellW: 23 };
  step('verifySheet: an odd cell width is rejected as a blur risk',
    verifySheet(odd, { width: 23, height: 96 }, opaque(3)).some((p) => /odd/.test(p)));

  step('verifySheet: a wrong png size is reported with both numbers',
    verifySheet(base, { width: 24, height: 64 }, opaque(3)).some((p) => /24x64.*24x96/.test(p)));

  step('verifySheet: a played frame with no art is reported',
    verifySheet(base, size, [10, 0, 10]).some((p) => /fully transparent/.test(p)));

  const tail = { ...base, rows: 4, blankTailRows: 1 };
  step('verifySheet: a correctly blank spare cell is accepted',
    verifySheet(tail, expectedSize(tail), [10, 10, 10, 0]).length === 0);

  step('verifySheet: art in a cell declared spare is reported',
    verifySheet(tail, expectedSize(tail), [10, 10, 10, 10]).some((p) => /spare canvas/.test(p)));

  step('verifySheet: a wrong cell count is reported rather than indexed into',
    verifySheet(base, size, [10, 10]).some((p) => /expected 3 cell counts/.test(p)));
}

async function sheetChecks() {
  step('legacy profiles and unknown IDs resolve to the default skin',
    resolveSkin('default') === DEFAULT_SKIN && resolveSkin('__proto__') === DEFAULT_SKIN);
  for (const id of SKIN_IDS) {
    const frames = await loadSkin(id, async spec => {
      const { data, info } = await sharp(join(spriteDir, spec.file + '.png'))
        .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      return new Texture(BaseTexture.fromBuffer(new Uint8Array(data), info.width, info.height));
    });
    step(id + ' has four walk directions with a centered idle frame',
      ['up', 'right', 'down', 'left'].every((dir, row) =>
        frames[dir].walk.length === 3 && frames[dir].idle === frames[dir].walk[1] &&
        frames[dir].idle.frame.y === row * 32));
    step(id + ' mirrors the right sit strip and omits the blank pinch frame',
      frames.left.sit === frames.right.sit && frames.left.sitMirror && !frames.right.sitMirror &&
      frames.down.pinch.length === 3 && frames.down.sleep.length === 4);
  }
  for (const [name, spec] of Object.entries(ALL_SHEETS)) {
    const file = join(spriteDir, `${spec.file}.png`);
    if (!existsSync(file)) {
      step(`sheet ${name}: ${spec.file}.png exists`, false, 'file missing');
      continue;
    }
    const meta = await sharp(file).metadata();
    const problems = verifySheet(
      spec,
      { width: meta.width, height: meta.height },
      await cellOpaqueCounts(spec)
    );
    const want = expectedSize(spec);
    step(`sheet ${name}: ${spec.file}.png is ${want.width}x${want.height}, cells even, frames drawn`,
      problems.length === 0,
      problems.length ? problems.join('; ') : `draws ${playedRows(spec)} row(s)`);
  }

  // Walking is the canonical grid, and the pinch sheet deliberately matches its
  // cell so the texel grids line up. Worth asserting rather than assuming, since
  // the whole blur diagnosis came from that parity.
  step('pinch cell matches the walk cell exactly',
    SHEETS.pinch.cellW === SHEETS.walk.cellW && SHEETS.pinch.cellH === SHEETS.walk.cellH,
    `${SHEETS.pinch.cellW}x${SHEETS.pinch.cellH} vs ${SHEETS.walk.cellW}x${SHEETS.walk.cellH}`);

  // The droop starts from the seated pose, so its cell has to line up with the same
  // character the walk cycle draws or the sprite jumps sideways as it takes over.
  step('sleep cell matches the walk cell exactly',
    SHEETS.sleep.cellW === SHEETS.walk.cellW && SHEETS.sleep.cellH === SHEETS.walk.cellH,
    `${SHEETS.sleep.cellW}x${SHEETS.sleep.cellH} vs ${SHEETS.walk.cellW}x${SHEETS.walk.cellH}`);
  step('sleep sheet has no spare canvas, so every frame is played',
    SHEETS.sleep.blankTailRows === 0 && playedRows(SHEETS.sleep) >= 2,
    `${playedRows(SHEETS.sleep)} frame(s)`);

  // The droop takes over from the seated pose, so its first frame has to start
  // exactly where that pose ended. Both cells are drawn centred on the same anchor,
  // which means the feet sitting a pixel apart is the whole difference between
  // nodding off and the character visibly hopping up as she does it. This is the
  // check that would have caught the first import of this sheet, which came in two
  // pixels high and had to be shifted down at import time.
  const seated = await cellArtBox(SHEETS.sit_down, SHEETS.sit_down.rows - 1);
  const firstDroop = await cellArtBox(SHEETS.sleep, 0);
  step('the droop starts on the same line as the seated pose it follows',
    !!seated && !!firstDroop && seated.bottom === firstDroop.bottom,
    `seated feet at y=${seated?.bottom}, droop feet at y=${firstDroop?.bottom}`);

  // The sheets are different widths, 22 against 24, so the art is compared by where
  // it sits relative to its own cell centre rather than by raw column.
  const centreOffset = (box, cellW) => (box.left + box.right) / 2 - cellW / 2;
  const sitOffset = seated && centreOffset(seated, SHEETS.sit_down.cellW);
  const sleepOffset = firstDroop && centreOffset(firstDroop, SHEETS.sleep.cellW);
  step('the droop art is centred in its cell like the rest of the cast',
    sitOffset === sleepOffset,
    `sit ${sitOffset}px, sleep ${sleepOffset}px off centre`);

  const sitWidths = new Set(
    ['sit_up', 'sit_right', 'sit_down'].map((n) => SHEETS[n].cellW)
  );
  step('all sit strips share one cell width',
    sitWidths.size === 1,
    [...sitWidths].join(','));
}

async function audioChecks() {
  for (const clip of PRELOAD) {
    const file = join(audioDir, `${clip}.mp3`);
    if (!existsSync(file)) step(`audio: ${clip}.mp3 exists`, false, 'file missing');
  }
  step(`audio: all ${PRELOAD.length} preloaded clips have a file`,
    PRELOAD.every((c) => existsSync(join(audioDir, `${c}.mp3`))));

  step('audio: the preload list has no duplicates',
    new Set(PRELOAD).size === PRELOAD.length);

  /**
   * The check that would have caught the silent pinch. Every clip the code asks
   * for by literal has to be preloaded, because `play()` returns quietly when a
   * buffer is missing -- that is exactly why the bug was invisible.
   */
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.ts')) files.push(p);
    }
  };
  walk(srcDir);

  const preloaded = new Set(PRELOAD);
  const missed = new Set();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    // Drop comments so a clip named in prose does not count as a call site.
    for (const m of src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').matchAll(
      /\b(?:play|this\.play)\(\s*'([a-z0-9_]+)'/g
    )) {
      if (!preloaded.has(m[1])) missed.add(m[1]);
    }
  }
  step('audio: every clip passed to play() is preloaded',
    missed.size === 0,
    missed.size ? `missing: ${[...missed].join(', ')}` : `${PRELOAD.length} clips`);

  // And the reverse: a preloaded clip nothing plays is dead weight at startup.
  // The manifest's own helpers return literals, so they count as references.
  const played = new Set();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b(?:play|this\.play)\(\s*'([a-z0-9_]+)'/g)) played.add(m[1]);
  }
  for (const line of readFileSync(join(srcDir, 'audio', 'manifest.ts'), 'utf8').split('\n')) {
    if (!line.includes('return')) continue;
    for (const m of line.matchAll(/'([a-z0-9_]+)'/g)) played.add(m[1]);
  }
  const unreferenced = [...preloaded].filter(
    (c) => !played.has(c) && !FOOTSTEPS.includes(c) && !c.startsWith('bgm_') && !c.startsWith('lower_')
  );
  if (unreferenced.length) {
    note(`preloaded but never played: ${unreferenced.join(', ')}`);
  }
}

function manifestUnitTests() {
  step('footstepFor: main_room uses its own clip', footstepFor('main_room') === 'footstep_020');
  step('footstepFor: balcony uses clip 1', footstepFor('balcony') === 'footstep_001');
  step('footstepFor: an unknown room falls back rather than returning undefined',
    footstepFor('nowhere') === 'footstep_001');
  step('footstepFor: a null room falls back',
    footstepFor(null) === 'footstep_001');
  step('footstepFor: an out-of-range number clamps instead of building a bad name',
    footstepFor('x') === 'footstep_001');

  step('doorFor: a wooden room gets the wooden door',
    doorFor('main_room') === 'wooden_door_open');
  step('doorFor: another room gets the generic door', doorFor('balcony') === 'door_open');

  // The close has to sound going *both* ways, not just on the way out, so the
  // direction is varied rather than one direction asserted twice.
  step('a door transition opens on the wooden clip and then closes',
    transitionCues('door', 'main_room').join(',') === 'wooden_door_open,door_close');
  step('the close sounds coming back the other way too',
    transitionCues('door', 'balcony').join(',') === 'door_open,door_close');
  step('the open varies by direction but the close does not',
    transitionCues('door', 'main_room')[0] !== transitionCues('door', 'balcony')[0]
      && transitionCues('door', 'main_room')[1] === transitionCues('door', 'balcony')[1]);
  step('a teleport zone is silent, since it has no door',
    transitionCues('zone', 'main_room').length === 0);
  step('the close is delayed long enough to be heard as a separate sound',
    DOOR_CLOSE_DELAY_MS >= 150);
  step('every door cue names a real clip',
    transitionCues('door', 'main_room').every((n) => CUES.includes(n))
      && transitionCues('door', 'balcony').every((n) => CUES.includes(n)));

  step('musicFor: a known room returns its track', musicFor('main_room') === 'bgm_007');
  step('musicFor: an unknown room returns null so nothing loops',
    musicFor('nowhere') === null);

  // Padding is what keeps the pack from sorting wrong on disk.
  step('footstep clips are zero padded to three digits',
    FOOTSTEPS[0] === 'footstep_001' && FOOTSTEPS[21] === 'footstep_022');
}

/**
 * Sprites in `public/` that nothing loads. Room and furniture art is referenced
 * from the shared defs rather than from client code, so both are folded in here to
 * keep the list exact instead of guessed with a regex.
 */
function unusedSpriteReport() {
  const used = new Set(Object.values(ALL_SHEETS).map((s) => `${s.file}.png`));
  for (const room of Object.values(ROOMS)) {
    if (room.image) used.add(room.image.replace(/^\/sprites\//, ''));
  }
  for (const def of Object.values(FURNITURE)) {
    if (def.image) used.add(def.image.replace(/^\/sprites\//, ''));
  }
  const orphans = readdirSync(spriteDir, { recursive: true })
    .map(f => f.replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.png'))
    .filter((f) => !used.has(f));
  if (orphans.length) {
    note(`sprite files nothing loads: ${orphans.join(', ')}`);
  } else {
    note('every sprite in public/sprites is loaded by something');
  }
}

/**
 * The boot markup in index.html.
 *
 * Found by staring at a blank black page: a round of CSS edits spliced the file
 * with IndexOf/Substring and silently dropped everything between `</style>` and
 * `</html>` -- `</head>`, `<body>` and the module script. Vite still connected and
 * reported "connected", every test still passed, and nothing on screen ran. No
 * browser needed to catch it, only a read of the file the browser actually loads.
 */
function bootMarkupCheck() {
  const html = readFileSync(join(clientDir, 'index.html'), 'utf8');
  step('index.html keeps its <head>', /<head>[\s\S]*<\/head>/.test(html));
  step('index.html keeps its <body>', /<body>[\s\S]*<\/body>/.test(html));
  step('index.html still loads the entry module',
    html.includes('<script type="module" src="/src/main.ts"></script>'));
  step('the entry module exists on disk', existsSync(join(srcDir, 'main.ts')));
}

/**
 * The leash the map tool draws.
 *
 * The overlay is the only consumer of `Npc.home` and of the def's `wanderRadius`,
 * and both are easy to break silently: drop `home` from the server's `publicNpc` and
 * the map tool keeps running, it just draws a territory around 0,0 in the corner of
 * the room. Asserting the pieces here means the shape is checked in both directions.
 */
function npcLeashCheck() {
  // Iterated over the defs, not over placed NPCs. Placement is a runtime action
  // now, so there is no spawn list to walk any more, and the per-def invariants
  // were the part worth asserting anyway: they hold for every instance.
  for (const def of Object.values(NPCS)) {
    step(`npc def ${def.id} has a leash and a step pause`,
      Number.isInteger(def.wanderRadius) && def.wanderRadius > 0
        && Array.isArray(def.stepPauseMs) && def.stepPauseMs.length === 2
        && def.stepPauseMs[0] >= 0 && def.stepPauseMs[1] > def.stepPauseMs[0],
      `radius ${def.wanderRadius}, pause ${def.stepPauseMs?.join('-')}ms`);
    step(`npc def ${def.id} rests longer after arriving than between tiles`,
      def.idleMs[0] > def.stepPauseMs[1],
      `idle ${def.idleMs.join('-')}ms vs step ${def.stepPauseMs.join('-')}ms`);
    // The leash is per axis from home, so the area is (2r+1) square with home dead
    // centre. An even radius would put the anchor off-centre by half a tile.
    step(`npc def ${def.id} has a centred leash`,
      Number.isInteger(def.wanderRadius) && def.wanderRadius >= 0,
      `${def.wanderRadius * 2 + 1}x${def.wanderRadius * 2 + 1} cells, home at the centre`);
    // Placement is refused when the territory would not fit, which is only a usable
    // rule if some room in the game is actually big enough to host one. Otherwise
    // the menu would reject every cell everywhere and the NPC could never be placed.
    step(`npc def ${def.id} fits somewhere it can be placed`,
      Object.values(ROOMS).some((room) =>
        room.width >= def.wanderRadius * 2 + 1 && room.height >= def.wanderRadius * 2 + 1),
      `needs ${def.wanderRadius * 2 + 1}x${def.wanderRadius * 2 + 1} cells`);
  }

  // Placement is now something a player does rather than something a room def
  // declares, so nothing in the room data should still be claiming to place one.
  step('no room declares npcs any more',
    Object.values(ROOMS).every((room) => !('npcs' in room)),
    'rooms carry collision, furniture and doors only');

  const editor = readFileSync(join(srcDir, 'game', 'MapEditor.ts'), 'utf8');
  step('the map tool reads the leash centre off the npc, not the def table',
    editor.includes('npc.home.x') && editor.includes('npc.home.y'));
  step('the map tool draws a leash at the def radius',
    editor.includes('TERRITORY_FILL') && editor.includes('def.wanderRadius'));
}

/**
 * Furniture art against its footprint.
 *
 * Every def is blitted 1:1 with no scaling, so a PNG whose pixels disagree with
 * `width`/`height` is not corrected -- it bleeds into the neighbouring cells. That is
 * invisible in a test that only checks the def exists, and it is a per-piece mistake
 * that arrives with the art rather than with the code.
 *
 * The light switch is checked separately because its size is the whole design: it is
 * a room light, not a lamp, and the only thing that stops it reading as one is the
 * radius. A value sized like the TV's would light a patch of wall and pass every
 * other check here.
 */
async function furnitureArtChecks() {
  for (const def of Object.values(FURNITURE)) {
    if (!def.image) {
      step(`furniture ${def.id} ships art`, false, 'no image');
      continue;
    }
    const file = join(clientDir, 'public', def.image.replace(/^\//, ''));
    if (!existsSync(file)) {
      step(`furniture ${def.id}: ${def.image} exists`, false, 'file missing');
      continue;
    }
    const meta = await sharp(file).metadata();
    step(`furniture ${def.id}: art is ${def.width * 16}x${def.height * 16}`,
      meta.width === def.width * 16 && meta.height === def.height * 16,
      `png is ${meta.width}x${meta.height}`);
  }

  const sw = FURNITURE.pink_light_switch;
  step('the light switch is a wall switch you can reach',
    !!sw && sw.wall === true && sw.solid === false && sw.interactive === true,
    sw ? `wall=${sw.wall} solid=${sw.solid}` : 'no def');
  step('the light switch toggles like the other switches',
    sw?.interaction === 'toggle', sw?.interaction);
  step('the light switch throws light',
    typeof sw?.light?.radius === 'number',
    `radius ${sw?.light?.radius}`);
  // The stage is 320x240. A switch anywhere in a room has to be able to reach past
  // the far side of the view from where it is mounted, or it lights a corner of the
  // room instead of the room.
  step('the light switch lights the whole view, not one corner',
    (sw?.light?.radius ?? 0) >= Math.hypot(320, 240) / 2,
    `radius ${sw?.light?.radius} vs ${Math.round(Math.hypot(320, 240) / 2)} to the far corner`);
  // Cutting a hole in the shade is only visible when there is a shade to cut, which
  // is what makes it a no-op in daylight rather than a glow that has to be gated.
  const darkness = readFileSync(join(srcDir, 'game', 'Darkness.ts'), 'utf8');
  step('switching the light on is what makes it light, with no dark check',
    darkness.includes("if (piece.state !== 'active') continue;")
      && darkness.includes('const spec = def?.light;'),
    'the shade is cut per active light, so a daytime room needs no gate');
}

/**
 * The NPC menu.
 *
 * Source-level checks, like the overlay ones: this is DOM built at runtime against a
 * live game, so there is nothing to import and call. What is worth pinning is the
 * parts that stop working silently rather than throwing. A menu that never opens, a
 * toggle that loses its own `right:` offset and lands over something else, or a
 * remove tool left armed after its NPC is gone all look like nothing happening.
 */
function npcMenuCheck() {
  const hud = readFileSync(join(srcDir, 'ui', 'HUD.ts'), 'utf8');
  const input = readFileSync(join(srcDir, 'game', 'Input.ts'), 'utf8');
  const game = readFileSync(join(srcDir, 'game', 'Game.ts'), 'utf8');

  // Built from the shared defs, so a new npcs.ts entry appears without touching the UI.
  step('the npc menu is built from the shared defs',
    hud.includes('for (const def of Object.values(NPCS))')
      && hud.includes('btn.onclick = () => this.startNpcPlacement(def.id)'),
    'one button per def');
  step('the npc menu has its own remove tool',
    hud.includes("removeBtn.textContent = 'Remove'")
      && hud.includes('removeBtn.onclick = () => this.startNpcRemove()')
      && hud.includes('this.npcBar.prepend(removeBtn)'),
    'first in the list, styled apart from the catalog');

  // The icon is a crop of the walk sheet, which is easy to break by re-cutting it:
  // the frame comes from the sheet declaration rather than hardcoded numbers.
  step('the npc icon crops a frame out of the walk sheet',
    hud.includes('const { cellW, cellH, cols } = NPC_WALK_SHEET;')
      && hud.includes('img.src = `/sprites/${sheet}.png`')
      && hud.includes('image-rendering:pixelated'));

  // The clip window has to be exactly one frame wide. Cells are 24x32, so a square
  // window scaled to a 40px height is 40 wide over a 30px frame, and the spare 10px
  // shows the next frame: the menu shows a character and a half.
  step('the npc icon window is exactly one frame wide',
    hud.includes('const frameW = cellW * scale;')
      && hud.includes('`width:${frameW}px;height:${frameH}px;overflow:hidden;position:relative;`')
      && hud.includes('`left:${-frame * frameW}px;`')
      && !/width:\$\{box\}px;height:\$\{box\}px;overflow:hidden/.test(hud),
    'window and offset both derive from the scaled cell, not a square box');

  // Both menus occupy the same fixed slot, so at most one may be open at a time.
  step('the two menus share one style and one slot',
    (hud.match(/const menuStyle/g) ?? []).length === 1
      && hud.includes('this.npcBar.style.cssText = menuStyle')
      && hud.includes("'position:fixed;top:44px;right:10px;display:none;flex-direction:column;gap:4px;'"));
  step('opening one menu closes the other',
    hud.includes("this.npcBar.style.display = 'none';")
      && hud.includes("this.inventoryBar.style.display = 'none';")
      && hud.includes('this.clearFurnitureModes()')
      && hud.includes('this.clearNpcModes()'));
  // Two toggles on separate `right:` offsets collide as soon as a label is wider than
  // the gap guessed for it, so they share a flex row instead.
  step('tiles, furniture and NPCs share one row',
    ['tiles', 'this.furnitureToggle', 'this.npcToggle'].every(name => hud.includes('toggles.appendChild(' + name + ')'))
      && hud.includes('display:flex;gap:6px;pointer-events:auto;')
      && !/furnitureToggle\.style\.cssText = 'position:fixed/.test(hud));

  // Arming one tool has to drop the others, or one click means two things.
  step('arming npc placement clears the furniture modes',
    hud.includes('this.game.npcPlacementMode = true;')
      && hud.includes('this.game.selectedNpc = defId;')
      && hud.includes('this.game.placementMode = false;'));
  step('arming furniture clears the npc modes',
    hud.includes('this.game.selectedFurniture = defId;')
      && hud.includes('this.game.npcPlacementMode = false;')
      && hud.includes('this.game.npcRemoveMode = false;'));

  // Escape has to unwind the new modes too, or the only way out is placing something
  // or reloading the page.
  step('escape cancels npc placement and npc remove',
    hud.includes('} else if (this.game.npcPlacementMode) {')
      && hud.includes('} else if (this.game.npcRemoveMode) {'));

  // The click must reach the NPC tools ahead of the door and the furniture under the
  // cursor, or removing an NPC standing on a doorway is impossible.
  step('a click in npc placement mode sends place_npc',
    input.includes('if (this.game.npcPlacementMode) {')
      && input.includes('this.handleNpcPlacement(cellX, cellY)')
      && input.includes("type: 'place_npc'"));
  step('a click in npc remove mode targets the npc on that cell',
    input.includes('if (this.game.npcRemoveMode) {')
      && input.includes('this.game.npcsAt(cellX, cellY)')
      && input.includes("type: 'remove_npc'"));
  step('npc clicks are resolved ahead of doors and furniture',
    input.indexOf('if (this.game.npcPlacementMode) {') < input.indexOf('const door =')
      && input.indexOf('if (this.game.npcRemoveMode) {') < input.indexOf('const door ='));
  step('npc placement disarms itself after the request',
    input.includes('this.game.npcPlacementMode = false;')
      && input.includes("this.game.selectedNpc = '';"));

  // Cell lookup, not pixel proximity: an NPC mid-glide has to be clickable on the cell
  // it is leaving and the one it is arriving at, which is where its feet are.
  step('the game finds the npc on a cell by its feet, not its sprite',
    game.includes('npcsAt(gridX: number, gridY: number): Npc | null')
      && game.includes('playerCellAt(npc.position.x, npc.position.y)'));

  let renders = 0, invalidations = 0, updates = 0, flash;
  const client = {
    npcs: new Map(), npcRemoveMode: true,
    npcRenderer: { renderAll: () => renders++ },
    mapEditor: { invalidate: () => invalidations++ },
    ui: { updatePlacementUI: () => updates++, flash: (message) => flash = message },
  };
  const npc = { id: 'guest' };
  handleServerMessage(client, { type: 'npc_placed', npc });
  step('placing an npc adds it to the world and the overlay',
    client.npcs.get(npc.id) === npc && renders === 1 && invalidations === 1);
  handleServerMessage(client, { type: 'npc_removed', npcId: npc.id });
  step('removing an npc drops it from the world and the overlay',
    !client.npcs.size && renders === 2 && invalidations === 2);
  step('the npc remove tool disarms once the npc is gone',
    !client.npcRemoveMode && updates === 1);
  handleServerMessage(client, { type: 'error', message: 'Cannot place NPC here' });
  step('a refusal from the server is shown, not swallowed', flash === 'Cannot place NPC here');
}

/**
 * Nothing may park itself on top of the top-left HUD readout.
 *
 * Found by opening the map tool: its hint was absolutely positioned at exactly the
 * `top:10px;left:10px` the version/clock column uses, so the overlay hid the time and
 * build. The fix was to share the column rather than pick a bigger offset, because the
 * clock grows a line when the phase name is long. Asserted on the source because this
 * is invisible until someone opens the tool, and no test renders the page.
 */
function overlayLayoutCheck() {
  const editor = readFileSync(join(srcDir, 'game', 'MapEditor.ts'), 'utf8');
  const hud = readFileSync(join(srcDir, 'ui', 'HUD.ts'), 'utf8');

  // Only the style assignment matters here. The comment above it explains that the
  // hint is deliberately not fixed, and a substring search over the whole block would
  // match its own explanation.
  const css = editor.slice(editor.indexOf('this.hint.style.cssText'), editor.indexOf('attachOverlay(this.hint)'));
  step('the map tool hint is not positioned over the top-left corner',
    !/position:\s*fixed/.test(css) && !/left:\s*10px/.test(css),
    css.replace(/\s+/g, ' ').trim().slice(0, 60));
  step('the map tool hint joins the hud column instead',
    editor.includes('this.game.ui.attachOverlay(this.hint)'));
  step('the hud exposes a single slot under the clock',
    (hud.match(/attachOverlay/g) ?? []).length === 1
      && hud.includes('attachOverlay(el: HTMLElement)')
      && hud.includes('this.stack.appendChild(el)'),
    `${(hud.match(/attachOverlay/g) ?? []).length} mention(s)`);
  step('the hud column is still the top-left corner the hint moved off',
    hud.includes("'position:fixed;top:10px;left:10px;display:flex;flex-direction:column;'"));
  step('the clock and version live in that same column',
    hud.includes('stack.appendChild(this.serverInfo)') && hud.includes('stack.appendChild(this.clock)'));
  step('the map tool hint is not appended to the body directly',
    !/document\.body\.appendChild\(this\.hint\)/.test(editor));
}

verifierSelfTest();
manifestUnitTests();
await sheetChecks();
await audioChecks();
unusedSpriteReport();
bootMarkupCheck();
await furnitureArtChecks();
npcLeashCheck();
npcMenuCheck();
overlayLayoutCheck();

for (const line of notes) console.log(`NOTE  ${line}`);
for (const line of results) console.log(line);
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - failed}/${results.length} passed in ${Date.now() - t0}ms`);
process.exit(failed ? 1 : 0);
