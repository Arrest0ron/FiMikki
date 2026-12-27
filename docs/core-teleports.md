# Starting rooms and hub teleport audit

All 26 active door tiles in 0010 lead to 25 distinct destinations. Both entrances to 2202 are present. All 25 destinations have a tested return to 0010. No reverse doors were generated. Existing soundtrack metadata for all 109 previously imported maps was compared with the pre-change catalog and retained.

| Metric | Before | After |
|---|---:|---:|
| Imported rooms | 109 | 126 |
| Hub door tiles | 6 | 26 |
| Hub destinations | 6 | 25 |
| Directed graph from 0002 | 38 | 57 |
| Reachable on foot including 0002 | 20 | 39 |
| Inter-room door tiles across the catalog | 147 | 189 |

The original depth limit had omitted 17 direct hub destinations. The expansion imported just those rooms, without rebuilding the whole world. Home, Balcony and Lower Room remain separate. The two other newly accessible destinations were already installed (1313 and 2001).

## How to walk the route

- 0002 has two working bed tiles. Stand at (8, 5) or (8, 6), face left and press Z to reach 0005. The north balcony leads to 0003. Approach facing up. A saved floor edit in the preview makes it a walk-on exit.
- 0005 has a southern door back into the dream bedroom 0004. Stand at (9, 14), face down and press Z. Direct map visits now spawn on the accessible balcony in 0003 and 0005.
- 0004 has the restored north door to 0005 and the eastern door to 0010. Stand at (14, 7) facing right for the hub.
- 0010 uses the original source coordinates. Door 22 to 1313 and door 10 to 0615 select one of four landing tiles by approach. Return events also support direction-dependent landings, including 2338.

## Checks

The isolated WebSocket test ran 38 outbound cases and 36 returns using real server movement, interaction distance, facing and exact arrival checks. It started each test through Visit, walked from spawn and returned without using Visit. The two bed tiles are one-way. A separate path search verified the approaches from original arrival coordinates. The reachability count uses the saved preview layout, including furniture and touch triggers. It is a static path calculation, not a manual playthrough of all 39 rooms.

Coordinates are zero-based. Facing means the direction the player looks toward the event. Return shows the event tile in the destination and the tile where the player reappears. For unrestricted doors the test uses one legal approach.

| From | Event | Exit tile | Facing | Destination and arrival | Return tile → arrival | Result |
|---|---:|---|---|---|---|---|
| 0002 | 5 | (9, 4) | up | 0003 (9, 14) | (9, 15) → (9, 5) | Pass |
| 0002 | 3 | (7, 5) | left | 0005 (9, 12) | One-way bed | Pass |
| 0002 | 4 | (7, 6) | left | 0005 (9, 12) | One-way bed | Pass |
| 0004 | 7 | (9, 4) | up | 0005 (9, 14) | (9, 15) → (9, 5) | Pass |
| 0004 | 8 | (15, 7) | right | 0010 (3, 4) | (3, 3) → (14, 7) | Pass |
| 0005 | 7 | (9, 15) | any | 0004 (9, 5) | (9, 4) → (9, 14) | Pass |
| 0010 | 6 | (3, 3) | up | 0004 (14, 7) | (15, 7) → (3, 4) | Pass |
| 0010 | 2 | (9, 3) | any | 0020 (25, 13) | (25, 11) → (9, 4) | Pass |
| 0010 | 3 | (15, 3) | any | 0021 (68, 24) | (68, 23) → (15, 4) | Pass |
| 0010 | 4 | (21, 3) | any | 0031 (24, 12) | (24, 11) → (21, 4) | Pass |
| 0010 | 9 | (3, 9) | any | 0081 (40, 6) | (40, 5) → (3, 10) | Pass |
| 0010 | 5 | (9, 9) | any | 0051 (12, 13) | (12, 12) → (9, 10) | Pass |
| 0010 | 7 | (15, 9) | any | 0061 (34, 25) | (34, 24) → (15, 10) | Pass |
| 0010 | 8 | (21, 9) | any | 0071 (48, 37) | (48, 36) → (21, 10) | Pass |
| 0010 | 21 | (3, 15) | any | 0887 (31, 35) | (31, 34) → (3, 16) | Pass |
| 0010 | 22 | (9, 15) | up | 1313 (57, 32) | (57, 31) → (9, 16) | Pass |
| 0010 | 22 | (9, 15) | down | 1313 (57, 30) | (57, 31) → (9, 14) | Pass |
| 0010 | 22 | (9, 15) | right | 1313 (56, 31) | (57, 31) → (8, 15) | Pass |
| 0010 | 22 | (9, 15) | left | 1313 (58, 31) | (57, 31) → (10, 15) | Pass |
| 0010 | 23 | (15, 15) | any | 1416 (10, 10) | (10, 9) → (15, 16) | Pass |
| 0010 | 30 | (21, 15) | any | 1971 (24, 36) | (24, 35) → (21, 16) | Pass |
| 0010 | 19 | (3, 21) | any | 0822 (136, 64) | (136, 63) → (3, 22) | Pass |
| 0010 | 10 | (9, 21) | up | 0615 (36, 35) | (36, 34) → (9, 22) | Pass |
| 0010 | 10 | (9, 21) | right | 0615 (35, 34) | (36, 34) → (8, 21) | Pass |
| 0010 | 10 | (9, 21) | down | 0615 (36, 33) | (36, 34) → (9, 20) | Pass |
| 0010 | 10 | (9, 21) | left | 0615 (37, 34) | (36, 34) → (10, 21) | Pass |
| 0010 | 11 | (15, 21) | up | 0171 (14, 7) | (9, 4) → (15, 20) | Pass |
| 0010 | 33 | (21, 21) | any | 1650 (90, 10) | (90, 9) → (21, 22) | Pass |
| 0010 | 13 | (3, 27) | any | 0014 (16, 5) | (16, 4) → (3, 28) | Pass |
| 0010 | 15 | (9, 27) | any | 0289 (72, 13) | (72, 12) → (9, 28) | Pass |
| 0010 | 12 | (21, 27) | any | 0091 (18, 13) | (18, 12) → (21, 28) | Pass |
| 0010 | 36 | (3, 33) | any | 2202 (36, 20) | (36, 19) → (3, 34) | Pass |
| 0010 | 17 | (21, 33) | any | 2001 (52, 45) | (52, 44) → (21, 34) | Pass |
| 0010 | 34 | (3, 34) | up | 2202 (36, 20) | (36, 19) → (3, 34) | Pass |
| 0010 | 40 | (9, 39) | up | 2763 (89, 9) | (89, 8) → (9, 40) | Pass |
| 0010 | 14 | (21, 39) | any | 3241 (18, 20) | (18, 19) → (21, 40) | Pass |
| 0010 | 31 | (9, 45) | any | 2338 (30, 43) | (30, 42) → (9, 46) | Pass |
| 0010 | 32 | (15, 45) | any | 3470 (12, 7) | (12, 6) → (15, 46) | Pass |

## Remaining conditional content

- 0002's computer and sound-room scripts include menu choices and sentinel coordinates (-1, -1). The alternate eastern exits require an item or debug state. The mirror, album and alternate balcony pages depend on progression. These were not converted to unconditional doors.
- 0004's ordinary balcony resolves to 0005. Alternate outcomes such as 0558 and 0180 require other state. Sleeping in the dream bedroom does not directly transfer to 0002 in the default script. No shortcut was added.
- 0005's 0379 branch is switch-gated. The startup wake-up checks in the dream rooms are automatic scripts, not walkable doors.
- 0010 event 16 at (3, 45) requires a source switch for the 0179 route. Its inactive tile stays closed. The alternate 2750 destination on event 6 remains conditional. The initial party includes actor 1 from the startup map, which enables 2001. No global unlocks were applied.
- Evaluation models the default branch, selected movement commands, simple bounded loops and the startup party. It does not emulate inventory progression, persistent RPG Maker state, menus or arbitrary movement scripts. The direction-specific landing feature only groups unambiguous transfers within one destination map.
- Playback assignments were left alone. New doors in previously imported rooms have no newly inferred route-specific music.

## Reproduce

Run npm run build, then node tools/core-teleports.test.mjs. Run node tools/map-connectivity.mjs 2 previews/core-reachability.csv for the path scan. Set FIMIKKI_DATA_DIR to the preview's save directory to include its edits. The normal regression command is npm run verify.

Branch behavior was checked against [EasyRPG's interpreter](https://github.com/EasyRPG/Player/blob/master/src/game_interpreter.cpp#L3471-L3558) and the [LCF start-position format](https://github.com/EasyRPG/liblcf/blob/master/src/generated/lcf/lmt/chunks.h#L62-L85).
