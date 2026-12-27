# Easy FiMikki

## Restoring a source checkout

The local engine, buildscripts and translations are separate Git checkouts.
Only the multiplayer engine changes are stored here as `engine.patch`.
From this directory, on a fresh checkout with no engine folder, run

```powershell
git clone https://github.com/ynoproject/ynoengine.git engine
git -C engine checkout --detach 9aa9a4bca1683ce430cd1fb1353f8b852994d3cb
git -C engine apply --check ../engine.patch
git -C engine apply ../engine.patch
./build.ps1
```

After editing the nested engine, run `node export-engine.mjs` here and review
the patch before committing the parent project. The exporter checks the base
revision and rejects unexpected untracked files. Review any new source files
before adding them to the export list. Keep the engine's upstream license
and attribution with any distribution.

Restore the local game source, generated `client/public/imports/catalog.json`,
and `language/en` and `language/default` directories before launching. The
translation source and legacy `player-js` download are linked below.

## Multiplayer

Run `node easy-fimikki/server.mjs --online` from the workspace. Open [Easy FiMikki Together](http://127.0.0.1:5187/) and use **Open second player** to test a guest session. The [multiplayer guide](MULTIPLAYER.md) covers controls, building, saved data, the engine build and test results.

## Original experiment on port 5186

Run `node easy-fimikki/server.mjs` from the FiMikki workspace with Node 22.20 and the parent project's dependencies installed. Open http://127.0.0.1:5186/ on this computer. The server binds to loopback only. Set FIMIKKI_MAP_SOURCE to override the local project directory containing RPG_RT.ldb.

## Try it

Both launch paths default to English. Choose Language at the title screen or append `&language=default` to a game link to use Japanese. The local language directory contains 172 English text catalogs and two metadata files from [YNOproject](https://github.com/ynoproject/ynotranslations/tree/e80d3f4dfd6b990ce0901c212ae5150215517222/2kki/en), credited to FlashfyreDev. The original image assets are unchanged, so lettering embedded in artwork and unmatched text can remain Japanese.

Select 0002 and click **Test room**. Press Z facing down for the cat. Face left and press Z for the chair. Use arrows to move and X for cancel/menu. **Play original start** follows the regular title sequence with workshop edits available. Direct room tests start with actor 1 and skip normal game initialization. They can produce different switches, music and event behavior. EasyRPG logged an event execution limit warning during 0002 startup. The two objects remained interactive.

The shared workshop uses the existing FiMikki catalog previews for 0002, 0005, 0010 and 0020. These previews are static. Choose Chair, Cat or Erase and click a tile. A placement replaces any workshop object there. Avoid the spawn, original events and doors. No collision checks run during placement. The server saves each change in lab.sqlite and broadcasts to other workshop tabs. Open a new test session to fetch changed maps. Existing games cache map files. Use fresh tests after changes because saves may reference old event IDs.

## Runtime

The server reads the original Yume 2kki files, builds a version 2 game index and appends native same-level events to LMU responses in memory. All source files stay unchanged. Artwork comes from CharSet/doctor_部屋椅子.png and CharSet/noraneko.png. The dialogue and event definitions are new. No external game artwork is needed.

The local player-js directory came from the [EasyRPG web build](https://ci.easyrpg.org/job/player-js/lastSuccessfulBuild/artifact/player-js.tar.gz), archived in player.tar.gz with SHA256 EEAFA58DC75DAB74B30C5B59DD3BF118D95D2C4E400F7E7DF2821145EAA70C28. Port 5187 uses the separate locally compiled fork in engine.

Run `node easy-fimikki/check.mjs` with the lab running to restore the demo chair at (9,7) and cat at (10,8), replacing workshop items at those two positions. This checks two WebSocket editors and parses the delivered Map0002 events.

