# Art

## Two copies of every sprite

```
client/src/sprites_imported/    source art, as exported from the pixel editor
client/public/sprites/          what the browser loads
```

The source art is flat, with a solid matte colour where the transparency should be.
The runtime copy has that colour punched out to real alpha. Both are kept because the
source is what you re-export from; the runtime copy is what must stay correct.

`sync-sprites.mjs` copies source to runtime. It does not key anything, so running it
on a new sheet will give you a sprite with a teal box around the character.

## Adding a player skin

1. Choose a stable lowercase ID such as `guest`. Store source exports in
   `client/src/sprites_imported/skins/guest/` and processed PNGs with transparency
   in `client/public/sprites/skins/guest/`. The top-level sprite sync skips skin
   folders so raw exports cannot overwrite processed animations.
2. Add `guest: skin('Guest', 'guest'),` to `SKINS` in `shared/src/skins.ts`.
   The key is the ID kept in SQLite. The arguments specify the display name and folder.
3. Run `npm run verify` from the project root and restart the game servers.
   In chat, use `/skin` to list choices and `/skin guest` to try the new one.

| File | PNG size | Frame layout |
| --- | --- | --- |
| `walk.png` | 72×128 | Three 24×32 frames per row, facing up, right, down, left. The middle frame is idle. |
| `sit_up.png`, `sit_right.png`, `sit_down.png` | 22×128 each | Four 22×32 frames from standing to seated. Left mirrors right. |
| `pinch.png` | 24×128 | Three 24×32 frames followed by a transparent cell. |
| `sleep.png` | 24×128 | Four 24×32 frames starting at the down-facing seated pose. |

The renderer shares textures for each skin. Movement and animation progress
belong to individual players. All skins use the same geometry in `client/src/sheets.ts`.
The NPC sheet is independent of the player manifest.

## Importing a vertical strip

From the project root, preview a strip before publishing it.

```bash
node client/tools/import-animation.mjs skins/urotsuki/pinch.png --cell 24x32 --dry-run
```

Omit `--dry-run` to write the processed strip to the matching runtime folder.
Use the background keying tool directly for multi-column walk sheets.

It reports per-frame opaque pixel counts, which is how you catch a frame that is
empty when it should not be, or full when it should be empty.

Two flags deal with exports that come in the wrong shape rather than the wrong size:

- `--pad WxH` grows the sheet to a whole number of cells with transparent fill,
  anchored top-left so it never crops art. Exports are routinely a pixel or two short
  of the grid; the sitting strip was exported 127 tall, which is one row short of
  four 32px cells.
- `--shift-down N` moves the art N pixels down *inside* its cells. Cells are drawn
  centred on the sprite anchor, so an export whose character sits higher than the
  rest of the cast makes the sprite jump the moment that animation takes over from
  another one, and padding cannot fix it because the offset is inside the cell rather
  than after it. The falling-asleep strip arrived with its feet 3px above the seated
  pose it continues from, and `--shift-down 3` put it back on the same line. The
  `the droop starts on the same line as the seated pose it follows` test in
  `client/test.mjs` guards it.

Under the hood it calls `key-out-background.mjs`, which is also usable on its own:

```bash
npm run key-bg -w @fimikki/client -- in.png out.png --color '#008080'
```

`--color` is an exact match, not a fuzz. A tolerance is available but defaults to 0
deliberately: with a non-zero tolerance, art that happens to share the background
colour gets holes punched in it, and that is much harder to notice than a leftover
background.

## Cell width is not negotiable

**Every cell must have an even width.** 24x32 is the house standard, because that is
the walk cycle's cell.

The sprite is anchored at its centre, `anchor.set(0.5, 0.5)`. With an odd cell width
the texel grid lands half a pixel off the pixel grid, and linear sampling smears
every frame into mush. This happened: the pinch sheet was exported at 23px wide and
came out visibly soft, sitting right next to a crisp 24px walk cycle, which is what
made it obvious it was a width problem and not a scaling one.

Nothing throws. It just looks wrong, and `client/test.mjs` now fails if any declared
cell width is odd.

## Spare canvas must be declared

A sheet may be taller than the number of frames you play, but the unused cells have
to be recorded in `client/src/sheets.ts` as `blankTailRows`.

`pinch.png` is 128 tall, which is four 24x32 cells, with art in only three. The
fourth is spare, so the pinch definition sets `blankTailRows: 1`.

Without that setting, the renderer plays the empty cell and the character vanishes for one
frame immediately before the teleport. The test fails on both mistakes: art in a
cell declared spare, and no art in a cell that is played.

`playedRows(spec)` is how the renderer derives the frame count, so the number of
frames played and the number of frames drawn cannot disagree.

## Adding a furniture piece

1. Add the image to `client/src/sprites_imported/`.
2. Key it into `client/public/sprites/`.
3. Add the definition to `shared/src/furniture.ts` with its footprint in cells.

The footprint decides which grid cells are blocked, so it has to match the art. The
sprite is drawn to scale against a 16px tile.

## Audio

```
client/public/audio/*.mp3
```

122 clips. Which ones exist and which get preloaded is declared once in
`client/src/audio/manifest.ts`, and `Audio.ts` imports that. Do not add a clip name
inline in `Audio.ts`; add it to `CUES` in the manifest.

`play()` returns silently when a buffer is missing, which is deliberate (audio should
never break the game) and is exactly why a clip that was played but never preloaded
produced no sound and no error. `client/test.mjs` asserts every literal passed to
`play()` appears in `PRELOAD`, so that mistake fails the build now.

It also lists clips that are preloaded but never played. That list is now empty:
`door_close` was the last one, and going through a door plays it. The list still
exists because a clip can be added to `CUES` and forgotten, and a silent report is
how you notice.

Door transitions go through `transitionCues(kind, roomId)` in the manifest, which
returns the clips for a space change. A door opens on the clip for the room being
left and closes 260 ms later behind you; the close does not depend on direction, so
both ways through get it. `kind` is passed in by the caller rather than detected,
because the client cannot tell a doorway from a bare trigger.

Doors are on the way out. Most moving between areas is meant to become a teleport
zone, which has no door and so no door sound, and `Transition` already has a `zone`
member returning no cues. Adding a zone means adding it there, not branching at
each transition site.

Unused sprites are reported the same way. `client/test.mjs` knows the full used-set
from `sheets.ts` plus the room and furniture defs in `shared`, so it does not need
guessing.

## Tools

| Tool | What it does |
| --- | --- |
| `key-out-background.mjs` | Exact-colour matte removal |
| `import-animation.mjs` | Validate a sheet, key it, report geometry |
| `sync-sprites.mjs` | Copy `sprites_imported` into `public` (no keying) |
| `import-sfx.mjs` | Import sound effects |
| `convert-sfx-to-mp3.mjs` | Convert sound effects to mp3 |

All need `sharp`, which is a root dev dependency.