# FiMikki

FiMikki is a shared apartment and a growing network of editable dreams. Explore
with friends, paint tile layers, and build a second home on a floating platform.

## What goes into Git

This is a source-only checkout. Keep the game pack, client sprite exports and
audio, generated imports, local player data, and third-party checkouts separately.
Restore the local asset folders listed in [.gitignore](.gitignore) before running
the game. See [map importing](docs/map-importer.md) and [the Easy FiMikki
setup](easy-fimikki/README.md) for additional inputs. Keep backups of your
artwork, saves and SQLite databases outside Git.

## First walk

- Click **Dream** at home or step through the mint portal on the lower room rug.
- Move with WASD or the arrow keys. Walk onto a mint gate to descend. Amber
  gates lead back. From the first dream, the amber gate leads to the lower room.
  Press **P** to wake up at home.
- Depth and route identify the same place for everyone. Left then right meets
  right then left. At increasing depths look for shifting materials, multiple
  moons and the skyline turning upside down.
- Click **Tiles** or press **T**. Choose a room palette and drag a swatch across
  the map. Right-click a cell to sample the active layer. Ground replaces the
  floor. Foreground draws above the player. Select **Restore original** or
  **Erase foreground**, then paint the cells to revert.
- **M** edits collision independently. **Esc** exits either tool. Door triggers
  pause while editing. Use **Furniture** to place objects in any dream.

[Design notebook and long-term roadmap](docs/dream-worlds.md) · [Tile and world internals](docs/tiles.md)

## Running it

Use Node.js 22.13 or newer with built-in `node:sqlite`. The server creates the database on startup.

```bash
npm install
npm run build -w @fimikki/shared
npm run dev -w @fimikki/server     # WebSocket server on :3000
npm run dev -w @fimikki/client     # Vite in another terminal
```

For an isolated demo, run `npm run build` followed by `npm run preview:demo`.
Open [the local preview](http://127.0.0.1:5174/). Each launch copies room JSON
into a new temporary directory and creates a separate player database.

Rebuild shared after changing protocol types or game rules. Every player can
edit the room, manage NPCs and adjust the shared clock.

## Tests

```bash
npm test           # client and server checks
npm run verify     # rebuild all workspaces and run the checks
```

- `client/test.mjs` checks assets, UI wiring and event handlers.
- `client/network.test.mjs` simulates overlapping snapshots and delayed
  movement messages without a browser.
- `server/movement.test.mjs` checks movement timing using a simulated clock.
- `server/npc-ai.test.mjs` exercises NPC behavior.
- `server/smoke.mjs` drives multiple WebSocket clients against temporary
  servers on random ports with isolated save directories.

## Where things are

```
shared/src/
  protocol.ts      every message the client and server exchange, as types
  skins.ts         playable skin manifest and default ID
  rooms.ts         room sizes, doors, background images, and the collision seed
  collision.ts     collision grid helpers and the movement checks
  furniture.ts     furniture definitions and their footprints
  types.ts         shared types, and MAP_CELL
  time.ts          hour to phase name
  index.ts         re-exports the above

server/src/
  index.ts         server lifecycle, room snapshots and command handling
  movement.ts      step validation and timing
  placement.ts     furniture and NPC placement rules
  profiles.ts      SQLite player profiles and safe arrival positions
  persistence.ts   per-room save/load, validation, atomic writes
  tools/
    room-layout.mjs   export/import a room layout as JSON

client/src/
  main.ts          entry point
  sheets.ts        sprite sheet geometry, verified against the PNGs by the tests
  game/            Game, Player, Room, Furniture, Input, Darkness, MapEditor
  audio/
    Audio.ts       Web Audio playback
    manifest.ts    which clips exist and which get preloaded
  network/
    identity.ts    browser profile token
    WebSocket.ts   transport and reconnects
    messages.ts    room update ordering and event handlers
  ui/
    HUD.ts         inventory, chat, clock, placement UI
  sprites_imported/  source art, including the flat background-coloured originals

client/tools/
  key-out-background.mjs   exact-colour background removal
  import-animation.mjs      validate a sheet and key it in one step
  sync-sprites.mjs         copy art from sprites_imported into public

client/public/
  sprites/         what the browser actually loads
  audio/           what the browser actually loads
```

## Player saves

The browser stores a random token in local storage under `fimikki.playerToken.v1`.
The server uses its SHA-256 hash to look up a row in `server/data/fimikki.db`.
Setting `FIMIKKI_DATA_DIR` moves the database and room files together. Stop the
server before copying the data directory for a backup.

Returning to the same browser origin restores the nickname, skin ID, room and
position. A blocked position moves the player to nearby floor. Players return
standing. Urotsuki is the default and currently the only playable skin.
Type `/skin` in chat to see choices or `/skin urotsuki` to select Urotsuki.
See [Adding a player skin](docs/art.md#adding-a-player-skin) for the PNG layout.

The newest tab takes over a shared profile. For two players on one computer,
use separate browser profiles. Clearing site data or changing the client origin
starts a new profile. There is no account recovery. Anyone with the token can
resume the profile, so keep it private and use HTTPS and WSS for remote play.

## Room saves

**Rooms are saved to gitignored JSON, not to code.** `shared/src/rooms.ts` holds a
blank collision grid per room as a *seed*. The first time you paint a wall or place
furniture in game, the real layout goes to `server/data/<roomId>.json` and the seed
is ignored. See [docs/layouts.md](docs/layouts.md) before resizing a room or you
will spend an afternoon confused by an edit that appears to do nothing.

**There is no reset button, on purpose.** A painted wall can make a room
unwalkable, and the player who painted it cannot necessarily fix it. Deleting the
room's JSON is the reset, and it is deliberately manual.

## Further reading

- [docs/architecture.md](docs/architecture.md) — how a frame gets from a keypress to
  the screen, who owns what state, and the message list
- [docs/layouts.md](docs/layouts.md) — saves, validation, moving a map between
  machines
- [docs/art.md](docs/art.md) — getting art in, and why cell width is not negotiable
## Map importer

Open **Maps** to browse the local project, import rooms and edit routes. Use **Tiles** to build with their chipsets. See [Import RPG Maker rooms](docs/map-importer.md) for catalog, inspection and import commands.
