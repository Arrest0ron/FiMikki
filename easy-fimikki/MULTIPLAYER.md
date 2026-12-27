# Easy FiMikki Together

See [the multiplayer roadmap and controls](ROADMAP.md) for housing, social features, session objects, backups, dream settings and test results.

Start from the FiMikki root with Node 22.20, the workspace dependencies, and the original game installed.

```powershell
node easy-fimikki/server.mjs --online
```

Open [Together](http://127.0.0.1:5187/) to resume your previous location or [the bedroom](http://127.0.0.1:5187/?fresh) for a fresh session. [Original start](http://127.0.0.1:5187/?story) runs the title sequence and lets you continue a saved game. Switching between these links restarts the game, so save first. Bedroom starts actor 1 in 0002 and skips the story initialization. This can change progression, sounds, and which original events run.

## Play together

- Select **Open second player** for a guest identity in a new tab. Walk away from the shared spawn to see both players. Regular tabs share the browser profile. Guests have a separate game save directory shared among guest tabs and a session-specific nickname token.
- Select **People** to save a nickname and skin or chat with people in your current room. Click **Back to game** after using side controls. Arrows move, Z interacts, X opens the game menu and F1 opens settings.
- Appearance overrides apply to the default syujinkou1 character at index zero. Actual in-game transformations take precedence. The network carries visible sprite, pose, facing, speed, jump, visibility, transparency and character flashes. Items, skills, switches, variables, save slots, story event state, screen pictures and music stay local. Players can overlap and experience different original events in the same room.
- English loads by default. Artwork comes from the original project. Japanese lettering inside images and strings missing from the text catalogs remain unchanged.

The server listens on 127.0.0.1 by default. For separate machines on a trusted LAN, set EASY_HOST to the host computer's specific private IPv4 address before launching and have everyone use that address in the URL. EASY_PORT overrides the port. The game files, profile tokens and edits travel over HTTP and WebSocket. All joined players can edit. Keep this development service off the public internet. The same browser on a different origin uses different storage.

## Edit a shared map

1. **World** lists known nearby rooms and shared rooms. Use **Open full graph** to drag, zoom, search and select a map. The graph covers the imported 126-room catalog plus custom rooms and portal links. Map ID travel can reach other local LMUs. Direct travel skips event checks, and uncatalogued maps default to the center, which can be blocked.
2. **Create** gives everyone a persistent 20 × 15 room with the original bedroom chipset. The virtual game index reserves 128 room slots, starting at 8000 for this project. New rooms share the original game’s common events. The sample Reading room is 8000.
3. **Build** places a chair, visitor, cat or portal at the clicked tile. Add a short line of dialogue or select a native appearance change for an NPC. This changes actor 1 on interaction and can be saved. Use Restore appearance to return to the original sprite. Portals take a destination map ID and zero-based tile coordinates. Face one and press Z. Place a return portal separately.
4. **Ground tile** and **Upper tile** display the current source chipset’s regular lower and upper tiles. The native engine handles collision and priority. Restore each layer independently or use × to remove a shared edit. Autotiling and changing chipset families are outside this editor. An edit replaces the previous entry in that cell and layer. Avoid original event triggers, occupied cells and exits. You can remove a blocking edit from the list even when you cannot walk.
5. The workshop applies edits between game frames. An open menu, an active workshop interaction or a suspended browser tab can delay rendering until play resumes. No game reload is necessary.

## Persistence and architecture

The Node server uses shared.sqlite for profiles, worlds and stable edit IDs. The older 5186 experiment uses lab.sqlite. The 5175 game is separate. The browser stores RPG saves with EasyRPG’s IndexedDB filesystem. A profile stores nickname, skin and last map position, with linked records for the journal, friends, party and home. Use the original save system to preserve personal game progress. Chat is transient.

The engine directory is a modified [YNO fork](https://github.com/ynoproject/ynoengine/tree/9aa9a4bca1683ce430cd1fb1353f8b852994d3cb). Its native player sprites and movement queue use a local WebSocket transport in multiplayer.mjs and online.js. No connection to public YNO services is needed. worlds.mjs extends the map tree in memory. engine/src/workshop.inc applies native events and tile changes. The server never writes to the original RPG project. No original story route is added automatically.

## Build and verification

The generated easy.js and easy.wasm are served directly. To rebuild with Docker Desktop, run `./easy-fimikki/build.ps1` from PowerShell. The Ubuntu builder mounts engine read-only and compiles inside the container. The initial dependency build uses the pinned EasyRPG buildscripts revision and downloads the SDK and libraries. Subsequent builds reuse the container. See engine/COPYING for engine licensing.

Run `node --test easy-fimikki/multiplayer.test.mjs` to exercise a disposable SQLite database, two WebSocket clients, profile recovery, pose changes, scoped chat, placement validation, portals, virtual LMU and LMT parsing, and persisted edits after reopening.

Two local browser sessions verified movement in 0002, the rainbow outfit, an NPC-triggered telephone transformation and restoration, local dialogue, blocking and removal, a new door to 0005, graph travel, custom room creation, both tile layers, and synchronized movement in 8000. The native bed event took one client through 0900 to 0005 while the other stayed in 0002. Test objects were cleared. Separate physical LAN devices, every story branch and every original effect have not been tested.

## Persistent houses and furniture

Use World → Create house. The game saves the interior, owner, return door and return coordinates in shared.sqlite. Use Place entrance here if you want an exterior portal. Remove entrance keeps the house and return door intact. A failed placement leaves the room slot free. Earlier paired entrances are adopted on startup. The regular browser profile is identified by its local token. Keep that browser storage to retain the My house shortcut. Guest identity lasts for its tab. Everyone can still visit a saved interior from Shared worlds.

To move or restore an entrance, stand outside at the new return point and choose World → Move entrance here. The original interior and furniture stay in place. The home address is shown in World. House doors are protected from normal editing. Avoid original scripted events and walls when choosing the return point.

Build has 48 extra types extracted in memory from the supplied ChipSet sheets. Choose Light sources, Seating, Sleeping, Tables & desks, Storage, Plants & flowers or Decor & electronics. Search filters the current category. All restores the full collection. Beds and seats reserve one resting place per piece. Face the piece and press Z to rest, then Z again or walk to leave. Storage pieces are decorative. Select a thumbnail and hover over the game to preview the tile. Mirror flips new pieces. Red indicates an unavailable position. All pieces use a single solid tile, even where artwork extends above the tile. Move selects an object and then its destination. Right-click or Escape cancels. Undo and Redo move the piece back and forth. Saved furniture must be moved or erased before replacement. The upper and lower paint layers remain separate. Use Z on chairs, the chaise, standing lamp and bed to sit, switch lighting or rest. Pushing a cube during play remains temporary. Move in Build saves its new position.

Run node easy-fimikki/test-tools/houses.mjs with Chrome and the test dependencies installed. It creates a private database on port 5199, furnishes a house, moves its entrance, restarts the server and checks both directions of travel. Run separately from game.mjs, which uses the same port.

## Local lighting

Choose Build → Light sources. Face a light and press Z. The lamp, standing lamp, amber lamp, fireplace, neon lamp, paper lantern and storm globe each have a light radius and tint. The regular Lamp tool retains its original saved object ID and displays the amber lamp artwork. Switches are shared and last until server restart. Furniture placement persists independently.

People → Presence & dreams includes local glow, optional dimming for custom rooms with lamps, and opt-in lightning. A switched-on storm globe produces one gentle cloud flash every 12 seconds for listeners who enable lightning. Reduced motion suppresses flashes. Light pools follow the camera and can overlap. Wall and character shadows are enabled by default in People → Presence & dreams. Each lamp casts from its tile centre. EasyRPG samples native lower and upper tile passage flags around the viewport, including tile substitutions and workshop paint. Light stops at edges blocked from either side. Tall furniture, pushable boxes and visible walkers cast additional shadows. A separate light can illuminate the opposite side. Lightning is an ambient effect.

Movement collision approximates opacity. Some impassable floor features such as water can block light, and passable wall art or doors implemented only as scripted events can let it through. Vehicles and original event sprites are excluded from the geometry sample. Local shadows track the walking sprite, remote shadows track reported tiles. Run node easy-fimikki/test-tools/shadows.mjs for the original 0002 wall, painted tile, undo, movement, furniture and independent-light checks.

The isolated test-tools/lighting.mjs browser check exercises multiple light sources, globe interaction, opt-in flashes and reduced motion. The two-client game.mjs test checks local light intensity and remote switching.

## My places

Open My places in the game header for a personal travel map. The mint marker identifies your current room. Click a thumbnail to inspect it. Use Return to last spot or the map entrance. Back in the header goes straight to the previous distinct room. Drag and zoom the graph or use Fit all and You are here. Solid lines show known crossings, dashed lines show direct trips. The Known exits list shows direction. The older catalog graph remains under World.

The server stores visit order, a personal name, stars and the last tile where you paused for about half a second. Visits from before this update lack timestamps and return tiles until revisited. A tile may later become blocked, so the entrance is also available. Direct travel bypasses native story triggers. A return does not restore story state.

Preview images come from the game canvas after a short pause and stay in this browser's IndexedDB. They exclude the chat and editor interface. Previously imported maps have fallback thumbnails. Brief transitions or dark rooms without a catalog image can lack a preview. Run node easy-fimikki/test-tools/atlas.mjs for the browser regression check.
Choose Off, Drizzle, Steady rain or Downpour under People → Presence & dreams → Storm globe · rain. Rain follows the shared globe switch independently of lightning. Density is saved locally. Reduced motion disables animated rain.
Storm volume controls the supplied PGR rain loop and optional Distant thunder clips. Rain loudness follows density. Thunder follows every second lightning cycle with a delay, even when visual flashes are disabled. The X menu hides weather, lights and labels while keeping ambience playing.

## Walking together

In People, choose a walker and click Pin walker for a persistent direction and distance display below the game. Invite them to a party. Requests appear below the game with accept and decline actions. Party members can use Regroup to jump to each other without another prompt. For other walkers the button asks permission to visit. Meet here shares your current tile with your party for 20 seconds. Go to marker visits that spot even if the sender has moved.

Shift + Enter opens party chat during play. Private chat keeps its recipient when the directory changes. If that player goes offline the draft stays in the input. Follow attempts to rejoin the same profile for one minute after a network interruption. Manual walking cancels following. The pin is a local preference. Run node easy-fimikki/test-tools/companions.mjs separately from the other browser tests to check reconnects and private chat.
