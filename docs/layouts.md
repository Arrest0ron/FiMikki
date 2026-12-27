# Room layouts and persistence

## The short version

A room's walls and furniture live in `server/data/<roomId>.json`. That directory is
gitignored. The collision grids in `shared/src/rooms.ts` are a seed used only until
a room has been saved once.

```
server/data/main_room.json     the real layout of main_room
server/data/balcony.json       the real layout of balcony
server/data/lower_room.json    the real layout of lower_room
```

## Why the seed in rooms.ts is not the map

This is the single most confusing thing about the project, so it is worth being
blunt: editing `collision: makeCollision(20, 15)` in `rooms.ts` does nothing once
that room has a save file. The server loads the save over the seed at boot. You can
edit that seed forever and the walls will not move.

There is no reset button, deliberately. A painted wall can seal a doorway and make
a room unwalkable, and the person who painted it may not be the person who needs it
fixed. So the reset is a file deletion, on purpose:

```bash
# back the room up first, see below
rm server/data/main_room.json
```

Next restart, that room starts from the seed again.

## Changing a room's size

Resize a room in `rooms.ts`, then delete its save.

A save records the grid size it was written for. If the room no longer matches, the
save is **refused, not resized**. Resizing would have to invent walls in the new
space or delete them, and nobody asked for either. The server says so on startup
and names the file to delete.

```
room "main_room": ignoring .../main_room.json, it describes a 20x15 room but
"main_room" is now 20x16.
  The room falls back to its blank canvas. Delete that file to retry.
```

## Moving a map between machines, or backing it up

`server/tools/room-layout.mjs` is the supported way in and out. Version control is
not the backup story here, because the data directory is deliberately untracked.

```bash
node server/tools/room-layout.mjs list
node server/tools/room-layout.mjs export main_room
node server/tools/room-layout.mjs export main_room --out backup.json
node server/tools/room-layout.mjs export main_room > backup.json
node server/tools/room-layout.mjs import main_room --from backup.json
cat backup.json | node server/tools/room-layout.mjs import main_room --from -
```

`list` shows every room and flags any save the server would currently refuse.

`export` prints the file exactly as it sits on disk, **including when the server
would refuse to load it**, and warns loudly on stderr when that happens. The point of
a backup is that it works on the day the file is broken; if export quietly refused to
emit a broken file you would find out at the worst moment.

`import` validates and then refuses rather than repairs, and leaves the existing save
untouched on refusal:

```
room-layout: refused, .../balcony.json was left untouched:
  - it describes a 20x15 room but "balcony" is now 20x16
```

A nearly-correct file is the dangerous case. Loading it would quietly change the map
in ways the person editing it cannot see. Refusing says what is wrong instead.

Restart the server after an import. The running server does not watch the data
directory for changes.

## The save format

```json
{
  "version": 1,
  "width": 20,
  "height": 15,
  "collision": [[0, 0, 1], ...],
  "furniture": [
    { "uid": "f_7", "defId": "bed", "gridX": 6, "gridY": 4, "rotation": 0 }
  ]
}
```

- `collision` — one number per cell, `0` open or `1` blocked. Nested arrays, rows
  first.
- `furniture` — `uid` identifies a piece across the wire and is what removal
  matches on. `gridX`/`gridY` is the top-left cell. `rotation` is 0-3.

`version` exists so a future format change can refuse old files instead of
misreading them.

## What validation rejects

Hand-editable and untracked means these files will be edited by hand, so they are
checked rather than trusted.

| Problem | Result |
| --- | --- |
| Not JSON, or not an object | Room falls back to the seed |
| `version` is not 1 | Room falls back to the seed |
| Grid size differs from the room | Room falls back to the seed |
| A collision row is the wrong length, or a cell is not 0/1 | Room falls back to the seed |
| A furniture entry is malformed or names an unknown def | **That piece** is dropped |
| Two pieces share a uid | The second is dropped |

Furniture fails one piece at a time on purpose. Someone deleting a furniture def
should lose one object, not the whole apartment.

Every rejection is logged with the path, so the file to delete is always named.

## uids

`furnitureUidCounter` is seeded at boot from the highest `f_N` on disk, so the first
piece placed after a restart cannot collide with a piece that already exists.

This is not hypothetical. Before it was seeded, the counter restarted at 0, so the
first placement after a restart got `f_1` — colliding with a persisted `f_1`.
Removal matches by uid and the overlap check compares uids, so nothing throws: it
silently deletes the wrong bed.

## Writes

Debounced 250 ms per room. Painting a wall arrives as a stream of individual tile
messages, and writing once per cell would be pointless churn.

Every write goes to `<file>.tmp` and is then `rename()`d over the target. Rename is
atomic on the same filesystem, so a crash mid-write leaves the previous save intact
instead of a truncated file that would cost the whole room.

Flushed on `SIGINT`, `SIGTERM`, and `exit`, so the last edit before a shutdown is not
the one that gets lost.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Server port. `0` binds a random free port, which is how the test suite avoids colliding with a running dev server. |
| `FIMIKKI_DATA_DIR` | `server/data` | Where saves live. Point it elsewhere to keep a second layout. |

## Who can build

Anyone connected can place furniture and paint walls. There is no permission model,
and that is a decision rather than an oversight: it is a shared apartment, and both
people are meant to be able to rearrange it.

It is the thing to revisit first if rooms ever stop being shared, since
`place_furniture` and `set_tile` in `server/src/index.ts` trust any joined socket.