# Easy FiMikki multiplayer

Keep the original RPG runtime authoritative for personal gameplay. Use shared.sqlite for durable workshop and social data. Keep temporary interactions in the room server. Never export private saves.

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Character state, reconnection, position, collision and idle presence | Implemented · browser and server checks passed |
| 2 | Social controls, chat, follow and travel requests | Implemented · integration checks passed |
| 3 | Interactive workshop and session state | Implemented · integration checks passed |
| 4 | Homes, interiors, editing history | Implemented · integration checks passed |
| 5 | Discovery, parties and puzzles | Implemented · integration checks passed |
| 6 | Optional dream mechanics | Implemented · integration checks passed |

## How to play

Start the online preview as described in MULTIPLAYER.md. The default link resumes the last position, Bedroom forces a fresh start in 0002 and Original start uses the native title and save slots. A position alone does not recreate a save. Continue from a real save for story progression.

1. In People, open Presence & dreams. Solid walkers blocks manual steps into visible peers. Follow uses the same native directional input path. It can get stuck behind scenery. Press an arrow to interrupt. Sleep changes the idle appearance until the next in-game key. Two minutes without activity triggers AFK. The default walker has original seated sprites. Effects and alternate skins retain their appearance and show the idle marker.
2. Select an online player before Add friend, Invite, Follow, Ask to visit or Private. Invites and visit requests expire after a minute. Accept by clicking the request. A friend entry is a personal bookmark, × removes it. Party membership persists. Nearby uses six Manhattan tiles. Private and party messages are delivered only to their recipients. Emotes use the selected audience. Text history stays in the page.
3. Build places shared objects. Face them and press Z. Move to stand up. Lamp brightness and the radio switch are room state. Each listener enables radio audio once per page. The radio plays the supplied 0426.mp3 alongside local BGM. Push cubes one tile at a time. Notes use native dialogue. Visitors support appearance, dialogue and an optional native flash and transformation of actor 1. Visitors and cats can branch on a lit lamp, a nearby party member in the room or the talking player's current transformation. If the condition fails they display the Otherwise line and skip the effect. This can affect your save.
4. World → Create house creates a 20 × 15 home with a return door at (10,12). Exterior entrances are optional. Visit also works directly. Add portals between arbitrary rooms for larger interiors. Build → Recent edits shows the last 20 changes. Undo and Redo are per person and map, one layer at a time. Changes to the same cell by another person can prevent undo. Creating the world itself is permanent.
5. The journal lists visited maps, bookmarks and observed crossings. Direct travel, accepted visits and position recovery do not count as doors. Party members see arrivals and share crossings when together at the destination. Depth is the shortest discovered directed path from 0002. For a two-person gate, stand on two sides with distinct identities and press Z. Footprints last six seconds.
6. Enable optional features under Presence & dreams. A ghost loops the most recent departing walk of at least three positions, capped at 96. Offline homeowners rest at (8,7). A remnant changes after one hour. Nightmare switches change the view for 15 seconds for participants. Matching transformations glow within three tiles. Distortion varies with route depth. Folded passages alternate between the mirrored and configured destination across all users. Check both arrival tiles before using them. Disable folded passages locally to avoid automatic travel.

## State boundaries

- Native EasyRPG controls original events, movement, collision, saves, music and personal progression. The online fork adds input hooks, a visual override, bounded native movement catch-up and character animations. There is no network execution of remote event scripts.
- multiplayer.mjs validates requests, maintains room subscriptions and transmits full poses on entry followed by changed fields. A browser token identifies the profile. social.mjs handles chat and requests. interactions.mjs owns the volatile seats, lights, radio, folded doors, cube positions and nightmare timer. These reset on server restart.
- ledger.mjs uses SQLite for homes, edit history, last position, discovery, party membership, friends and recent paths. The server creates a dated SQLite snapshot at startup before migrations and checks hourly for a new UTC day. The last seven dated files are retained beside the database. Backups contain tokens. Keep them private. SQLite uses write-ahead logging. Stop the server and preserve the database with any companion -wal and -shm files before restoring a dated snapshot into a clean location. EASY_DB can point to a separate test database.
- online.js connects the native runtime and editor. together.js handles social UI, overlays and network measurements. People → Network shows round-trip time, map updates, queue length and traffic in characters over two seconds.

## Limits

Trusted players can travel and edit freely. This is not an authoritative anti-cheat server. The server checks map coordinates, sprite names, pose ranges, interaction proximity, destinations, edit conflicts and message rates. Story warps can move several tiles at once. Peers may see different original events. New object placement and pushes cannot determine whether a native event, wall or story trigger blocks a tile. Avoid exits and original events. Session objects, labels and overlays can lag in suspended tabs. A virtual home uses a reserved map slot. There are 128 slots. No original LMU or soundtrack files are modified.

## Verification log

Run from the root with Node 22.20, Chrome, the original project and the compiled runtime.

```powershell
node --test easy-fimikki/multiplayer.test.mjs
npm.cmd ci --prefix easy-fimikki/test-tools --ignore-scripts
node easy-fimikki/test-tools/game.mjs
```

The browser suite uses headless Chrome contexts, temporary profiles and an isolated SQLite file on localhost port 5199. Network tests use a random port. The live preview on 5187 passed HTTP checks for the engine, native maps, virtual tree, English text and tiles. SQLite quick_check returned ok with the existing shared room and no test edits.

- Rebuilt WebAssembly with the cached Docker toolchain. JavaScript syntax checks and engine diff checks passed.
- Browser checks exercised simultaneous native movement, AFK and sleep, chat, party invitations, visits, following, collision, profile recovery, socket reconnection, home creation, seating, shared lamp and radio playback, pushing, undo and redo, trails, bookmarks and a two-person gate. A missing gate dialogue field initially crashed the native bridge. Added fallback text and confirmed transfers. Map 0005 can immediately run original transfers, so the repeatable gate test targets 0002.
- Verified nightmare tint, recent-path replay, sleeping homeowner, persistent note, mirrored arrival at (10,2), native Telephone transformation, matching glow and conditional NPC branches. The original bed still enters 0900 from 0002 and the distortion check recorded depth 1. Emote delivery passed. Idle and remnant aging tests advance timestamps to cover the thresholds.
- Server checks cover malformed placements, pose bounds, private, nearby and party delivery, edit conflicts, database reopen and backup creation. A single-coordinate message used 30 bytes versus 191 bytes for the initial JSON pose. The 24-client loopback burst delivered 4,416 deltas in 107 ms with SQLite WAL enabled. This is a local synthetic workload. It does not predict internet performance.
- Browser pairs typically loaded in about 2.7 seconds locally. No public network deployment or exhaustive playthrough of original maps, saves, animation IDs or transformations was performed. Native events which draw separate screen pictures remain personal. The tests exercise selected paths through every phase.

