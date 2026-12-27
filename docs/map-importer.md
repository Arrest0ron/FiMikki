# Import RPG Maker 2000/2003 rooms

## In-game World studio

Open **Maps** while connected to the development server.

1. Choose **Browse** and search by ID or name. The server renders eight previews at a time and caches them under `previews/lmu/thumbs`. Each failed preview shows its own reason. If you replace source assets, clear the matching thumbnail cache to regenerate previews.
2. Click **Import**. The room becomes available to everyone immediately. **My rooms** lets you visit it or edit its routes. Imports update the shared project catalog even in an isolated demo. The demo isolates player profiles, layouts and routes.
3. Choose **World graph** and click a room node. The diagram groups rooms by depth. Drag empty space to pan, scroll over the graph to zoom, or use the arrow keys while the canvas is focused. Dragging a room saves its position locally in this browser. **Auto layout** resets local positions. **Fit all** shows the network, **Center** returns to the selected room, and **Expand** hides the editor. Choose **Larger maps** to give the two door pickers the full width. Drag a zoomed map to pan without placing a door. The list below the images shows outgoing doors. Choose the destination, click the exit on the left and optionally a landing tile on the right. **Zoom to tile grid** enlarges the selection. Click **Connect** for a one-way link. Add another for a custom return path. Use open floor and avoid existing doors and spawn points for exits.
4. Save **Depth** (0–999) and **Absurdity** (0–100) to change a room’s position in the route ordering. These values do not change the artwork. **Generate branches** uses the selected room as the root, orders the other imports by depth and absurdity, and builds a binary tree with return gates. Each child gains one depth and ten absurdity points up to the limits. This replaces earlier generated routes and child levels but keeps manual links. Routes are stored in `world-routes.json` in the server data folder.
5. Press **T** and choose an imported chipset. Each supported 480 × 256 PNG adds its unique, visible 16 × 16 swatches to the palette. These are static cells, including individual autotile fragments. Use **Show**, **Fade** (35%) or **Hide** to inspect the foreground and toggle **Events** separately. These local view settings reset when you close the editor. Choose **Foreground** to paint above characters.

The game server runs the local converter. Set `FIMIKKI_MAP_SOURCE` to a trusted project directory before starting it if discovery is ambiguous. All joined players can import and edit. For a deployed static build, serve `client/public/imports` at `/imports/` for live additions or rebuild the client after importing.

## Remove or restore a room

Open **Maps → My rooms** and choose **Remove** on an imported room. Everyone must leave it first. Removal applies to this shared world and disables incoming and outgoing doors. Players whose last saved location was removed return home when they reconnect. The source files, generated assets, tile palette, layout and routes stay available. Connected imports do not automatically restore removed maps.

Open **Removed maps** at the top of **My rooms** or search **Browse** and choose **Restore** to bring it back. Built-in rooms cannot be removed.

## Import a connected region

Use **Connected…** on a map card, or open **Maps → Connected import** and enter a starting map number. Choose a depth and click **Scan routes**. Scanning only reads event records. Check the counts before importing, since a single hub can lead to many maps.

- Depth 0 means the start only. Depth 1 includes direct outgoing destinations. Breadth-first traversal follows all fixed destinations, including conditional ones, once per map. It reuses existing rooms and keeps their edited levels. New rooms get their shortest hop distance as initial depth.
- **Import and connect** converts missing rooms one by one and publishes the shared catalog at the end. Failed renders are listed individually. You can scan again and retry. Existing art, furniture, saved collision and manual routes take precedence.
- The importer keeps original source and landing coordinates, including one-way links, cycles and cross-links. It never generates a reverse link. A unique action destination becomes a blue interaction door. Press **Z** or **Enter** facing it, or click it from beside it. Touch destinations activate on entry. A blocked exit with adjacent floor becomes an interaction instead of changing collision.
- This is a static conversion. The evaluator selects the highest matching page with switches initially off and variables initially zero. It traces nested conditions, player facing, early exits, forward labels, switch operations and integer arithmetic. Database common calls and explicit local page calls share state within a trace. Known variable triples can resolve recall commands. This is a per-event snapshot, without startup scripts or persistent RPG Maker state. Unsupported tests cannot resolve competing destinations. The unique-destination fallback still works for simple routes. Inaccessible arrivals and automatic or parallel events stay recorded for review. Dashed graph edges show room pairs without an active door.
- Command-line equivalents are `npm run maps -- plan 2535 2` and `npm run maps -- network 2535 2`. Restart the server after command-line imports. Use **Generate branches** separately only if you want extra generated routes.

## Building routes from original events

Choose **Edit routes** on an imported room. Violet cells indicate recorded transfers. Gold cells are active shared doors. **Original teleports** groups identical event destinations and lets you filter by availability. A single event can have several possible destinations.

- **Import #** loads a missing destination and returns you to the source room. The importer can automatically connect eligible direct transfers when both maps exist.
- **Use endpoints** copies both coordinates into a private draft. Change either cell or choose a different room. The server checks for blocked tiles and conflicting exits when you click **Connect**.
- **Connect** creates a one-way walk-on door for everyone. This explicitly bypasses any original action, switch or scripted condition. Create a separate return link if needed.
- **Remove** disables an imported door in this world's route file, or deletes a custom or generated route. The recorded transfer remains available for reuse. Built-in apartment exits stay protected.

## Command line

From the repository root on Windows, use a trusted copy of EasyRPG lmu2png.exe next to RPG_RT.ldb, RPG_RT.lmt, the MapNNNN.lmu files and their graphics folders. The importer looks up to three directories deep. Append `--source "D:\path to project"` to select a project explicitly. The parser reads Shift_JIS names and both preview and import pass code page 932 to the converter.

```powershell
npm run maps -- catalog
npm run maps -- inspect 2533
npm run maps -- import 2533
npm run maps -- import 2535 --replace --spawn 11,8
```

Open `previews/lmu/catalog.html` to search by name or number. Run catalog again after importing to refresh the thumbnails. Only imported rooms have thumbnails. Use space-separated IDs for a batch. Inspect prints the suggested zero-based X and Y coordinates, chipset, panorama, passage counts and teleport candidates without rendering.

Restart the game server after a command-line import. A production client also needs rebuilding to copy new images. Keep `client/public/imports` available to the server. Open **Maps**, select a room, and press **P** to go home. **T** paints over the background and **M** edits collision. Erasing paint reveals the original image. Furniture and player positions use the existing save system.

## Conversion rules

- Every map has its own ID such as `lmu_2535`. Importing a second project with overlapping numbers requires care. The importer refuses duplicates unless you specify `--replace`. Refreshing a definition keeps existing saves, including compatible collision overrides. Keep old images for clients with cached catalogs.
- The importer keeps a flat overview and splits visible overhead tiles from the ground using chipset priority bit 0x10. Transparent pixels reveal the player or scenery underneath. Maps above 2,048 pixels on either axis use a small overview and 1,024-pixel chunks that load near the camera. Keep the matching chunk folder alongside each overview. Conversion still needs enough memory for the original bitmap. The parser guards against invalid dimensions above one million cells.
- When there is no usable chipset, an available panorama PNG is scaled to the room. A room with neither graphic reports what is missing.
- The importer picks a spawn in the largest connected floor area. Maps without usable tile passages fall back to open terrain before applying events. Use **M** to edit the result and **Shift + drag** to open all edges of a cell. Neighboring tiles retain their own restrictions.
- In the collision overlay red marks walls and violet marks blocked cells with event geometry. Gold arrows on dark tiles show permitted local edges. Hover to check exits after applying the neighboring edge too. Furniture is checked separately during play.
- Each step checks the departure bit and opposite arrival bit. Upper tiles marked above defer to the lower layer after checking their own bits. Wall autotile shapes can allow passage. Default same-layer events occupy a cell. The highest ID below-player tile event can replace terrain passage. Moving events stay at their starting coordinates and unknown page conditions are skipped. Existing binary saves keep edits that differ from the old seed. Legacy paint identical to the old default cannot be distinguished from untouched floor.
- Reference implementation [EasyRPG map passage checks](https://github.com/EasyRPG/Player/blob/master/src/game_map.cpp#L960-L1068).
- Each import rebuilds doors for single-page unconditional player-touch transfers with a unique source cell and walkable endpoints in imported rooms. Review the links in `client/public/imports/catalog.json` for other triggers. The importer evaluates a subset of commands at import time. Test routes before relying on them.
- Use only material you have permission to distribute when sharing a build. Keep the source pack outside public directories.

## Measuring original connections

Build with `npm run build` and run `node tools/map-connectivity.mjs 2 previews/tree-0002.csv`. The report uses the published catalog and the server layout directory selected by FIMIKKI_DATA_DIR. Run without the output path to print counts only. Stop editing during the scan so saved layouts reflect current play.

After the [starting room fixes](core-teleports.md), 126 imported maps have 189 inter-room doors connecting 161 ordered pairs. The graph reaches 57 maps including 0002. Walking from its spawn reaches 39. The search checks saved collision, furniture, both passage edges, required approaches, internal jumps, action doors and forced touch transfers. It excludes editor visits and other shortcuts. Unreachable exits are relative to the starting room. The last column also lists original transfer commands with blocked targets, including inactive alternatives. These figures describe a static layout, without subsequent edits or scripted movement.

For a live check, approach the bed in 0002 from (8,5) facing left. Use the bed to reach 0005, then the southern exit to 0004 and the eastern exit to 0010. The north door returns to 0004. The balcony in 0002 still requires facing up.

### Evaluation limits

- Each facing starts with fresh state. No startup or parallel execution, inventory simulation, persistent switches, or menu choices. Random values and unsupported operands become unknown. Uncertain writes invalidate the affected values. An uncertain transfer stays unresolved. The existing unique-destination fallback may still expose a gated route if there is only one possible recorded destination.
- Call depth is capped at 16 with a 20,000-step budget per facing. Backward jumps, unbounded loops, dynamic call targets and unsupported control flow can stop a trace. Presentation commands are skipped. Explicit turns set facing. Transparency and phasing commands preserve it. Other movement commands can invalidate it.
- Eventless intermediate maps such as 0900 are inferred from later transfers in the same script or database sequences. This heuristic can miss an intended stop. No floor cells are carved and no reverse route is invented. A door can use a separate landing for each proven approach within a single destination map. Multiple competing destination maps stay unresolved.
- Command IDs follow [liblcf event commands](https://github.com/EasyRPG/liblcf/blob/master/src/generated/lcf/rpg/eventcommand.h) and [database fields](https://github.com/EasyRPG/liblcf/blob/master/src/generated/lcf/ldb/chunks.h).

## Room music

Open **Maps → My rooms → Edit routes → Room music** or select a room in **World graph**. The panel shows the default and any special arrival tracks. Select a soundtrack or Silence. Preview is local. Adjust volume, pitch, pan and fade-in milliseconds. Save music applies the override to everyone, including players already there. Restore original removes it. Shared overrides live in world-routes.json and survive catalog refreshes.

The music importer runs after connecting rooms. Run `npm run maps -- music` to refresh only audio metadata and assets for existing rooms with their source project available. Add `--source <folder>` as needed. Restart the server after command-line refreshes. Run `node tools/music-report.mjs previews/music-rooms.csv` for the automatic coverage report, which excludes manual overrides and the three original FiMikki rooms.

- Map metadata follows [liblcf music modes](https://github.com/EasyRPG/liblcf/blob/master/src/generated/lcf/rpg/mapinfo.h). Parent lookup follows the source map tree, even when the parent is outside the import. Cycles stay unresolved.
- The importer traces default automatic and parallel pages, common events, and music commands on the selected transfer paths. It uses [RPG Maker playback parameters](https://github.com/EasyRPG/Player/blob/master/src/game_interpreter.cpp#L2012-L2026). A saved override wins, followed by a post-transfer cue, destination default, then a pre-transfer cue. An event-controlled room with no change can continue the prior track on a transfer. Direct visits lack an incoming script. Explicit OFF means silence.
- Each player loads the selected asset on demand. Same-track transitions keep the playhead. Overrides and playback settings are shared, playback clocks are local. Previews temporarily replace local music. Tracks loop as complete files. Dynamic game state, timed sequences of multiple commands, conditional choices and custom loop markers are not fully simulated.
- Conversion requires FFmpeg on PATH. Source names are matched inside Music. Only referenced tracks are converted to hashed MP3s under client/public/imports/music. MIDI rendering uses spessasynth_core with Windows gm.dls or an SF2/DLS path in FIMIKKI_SOUNDFONT. Different instrument banks can change the sound. Missing files stay flagged for review.

## Rebuilding foregrounds

Run `npm run maps -- layers` with the source project available, then restart the game server. New imports generate layers automatically. Event graphics use the initial matching page and its below, same or above priority. Same-level sprites sort by foot position. Runtime page changes and animations are not reproduced. Missing character sheets leave affected graphics absent.

Open `/foreground-check.html` on the development server with Map 0020 imported. The test compares rendered pixels behind the shelf at (4, 14) and in front at (7, 17). Hide the foreground to reveal the rear player.
