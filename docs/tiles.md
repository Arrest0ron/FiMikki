# Tile maps and dream routes

## Rebuilding the catalog

Run `npm run tiles` after changing the three room PNGs. Rebuild shared and restart both services. The generator reads the original PNGs at 16×16, indexes identical RGBA cells once, and checks that every reconstructed byte matches. `npm run verify` checks the committed catalog against the source PNGs.

The browser loads the original PNGs as texture atlases. Every cell references one rectangle. The atlas index lives in `shared/src/tileCatalog.ts`. Tile IDs derive from pixel content so inserting a tile elsewhere does not renumber saved edits. Back up art before replacing it. An edit whose pixels no longer exist in any atlas is skipped on load.

## Editing

Two visual layers are editable. A ground override replaces the authored or generated cell. A foreground tile covers actors and furniture. The map tool controls a separate collision grid. Changing art does not change doors, collision, furniture or NPCs.

The browser sends a `paint` command with the current room ID, layer, cell and tile ID. The server validates the coordinates, layer and tile before broadcasting `painted` to that room. A null tile removes an override. The latest accepted edit to a cell wins. The server saves only visual overrides under the optional `art` field of the existing v1 JSON, keyed by layer and coordinates. Existing saves without art work unchanged.

## Dream addresses

The versioned generator in `shared/src/dreams.ts` creates a shared room from `dream_v1_<depth>_<lane>`. Lanes start at zero internally. Route numbers in the HUD start at one. At depth d there are d rooms. The two upper gates lead to the same lane and the next lane at depth d + 1. The bottom gates reverse those connections. The first amber gate leads to the lower room. Pinching always returns to the apartment.

This first generator has four platform patterns and three material families. It varies the skyline, stars, floor, moons and cutouts by address. It reserves a continuous route to every portal before any player edits. Art, collision and furniture changes persist in per-room JSON. SQLite remembers the current address and position. Live NPCs pause in empty rooms, and rooms with no players, NPCs or pending writes are evicted every 30 seconds.

Generated rooms do not need a file until someone edits them. Keep v1 generation stable when introducing new algorithm versions. Future work includes more biomes, nested houses, persistent NPCs, journal and bookmarks. See the [design notebook](dream-worlds.md).
