# Architecture

## Shape

Three workspaces in one npm monorepo. `shared` is a compiled library the other two
import; `server` and `client` never import each other.

```
client ──WebSocket── server
   │                    │
   └──── @fimikki/shared ┘   types, room defs, furniture defs, collision helpers
```

The client never imports server code and there is no shared mutable state. The
contract is `shared/src/protocol.ts` and nothing else.

## Who owns what

The server owns player positions, collision, furniture, NPCs and the clock.
All joined players have the same editing rights.

- Input predicts a step locally and sends the destination on arrival.
  `server/src/movement.ts` checks direction, distance, collision and timing.
  One extra step can arrive early to accommodate jitter. Rejected steps send
  the sender a `player_moved` correction and tell the room the player stopped.
  Ordinary echoes cannot rewind local input.
- The client tags commands with its room ID. The server ignores a command
  tagged for a room the player already left. Older clients may omit the tag.
- `RoomInbox` queues updates during asset loading. The newest room snapshot
  replaces any pending one. After the snapshot is installed, updates replay
  in arrival order before the room fades in.
- Repeating join refreshes the current snapshot. A new connection gets a fresh
  public ID. A private browser token restores the saved nickname, skin, room
  and position from SQLite. Tokenless clients receive temporary players.
  A second socket claiming the same token replaces the first (close code 4001).
  The server pings every 30 seconds to clean up lost connections.
- Anything that must be true for everyone has to go through the server. The cheek
  pinch animation is the deliberate exception: it is local-only flavour, so remote
  players do not see it. Only the completion, which changes rooms, is networked.
- Falling asleep is derived rather than sent. Sitting down is already networked, so
  each client starts its own ten second wait when a seated player settles facing
  down. Remote players see the droop without a message for it, and clients that were
  late to the sit simply start counting late.

## A frame, end to end

1. `Input.ts` captures a keydown and turns it into intent.
2. `network/WebSocket.ts` sends a protocol message.
3. `server/src/index.ts` validates the intent against collision and the room.
4. On success the server mutates its own state and broadcasts to the room.
5. `network/messages.ts` receives it and updates the `Player` render state.
6. `Player.ts` draws, picking the walk frame from step progress rather than a
   free-running timer, so the animation speed follows movement instead of drifting.

## Client modules

| File | Responsibility |
| --- | --- |
| `main.ts` | Boots Pixi and `Game` |
| `game/Game.ts` | The app, room loading and transitions |
| `game/SkinTextures.ts` | Slice the registered PNGs into reusable PixiJS frames |
| `game/Player.ts` | One player sprite: walk, sit, sleep, pinch, and their textures |
| `game/Room.ts` | Background image and door placement |
| `game/Furniture.ts` | Placed-piece sprites and ghosts |
| `game/Input.ts` | Keys and clicks to intent |
| `game/Darkness.ts` | The lighting overlay |
| `game/MapEditor.ts` | The map tool, `M` |
| `game/ChatBubble.ts` | Speech bubbles |
| `ui/HUD.ts` | Inventory, chat box, clock, placement info |
| `network/WebSocket.ts` | Connection and reconnects |
| `network/messages.ts` | Snapshot ordering and event handling |
| `sheets.ts` | Sprite sheet geometry. No imports, so tests can read it |
| `audio/Audio.ts` | Web Audio playback |
| `audio/manifest.ts` | Which clips exist. No imports, so tests can read it |

## Protocol

Client to server:

| Message | Purpose |
| --- | --- |
| `join` | Initial name, optional browser token and initial skin ID |
| `set_skin` | Select a registered skin ID |
| `move` | Absolute target position, pixels |
| `stop` | Stop, and report facing |
| `sit` | Sit down or stand up |
| `interact` | Use a piece by uid |
| `place_furniture` | Place by def and grid cell |
| `remove_furniture` | Remove by uid |
| `place_npc` | Place an NPC by def and grid cell |
| `remove_npc` | Remove an NPC by id |
| `set_tile` | Paint or clear a collision cell |
| `use_door` | Move between rooms |
| `skip_time` | Jump to the next phase |
| `advance_time` | Move the clock by hours |
| `pinch` | The pinch completed |
| `leave` | Leave cleanly rather than dropping the socket |

Server to client:

| Message | Purpose |
| --- | --- |
| `welcome` | Player id, room, spawn point |
| `room_state` | Full room: collision, furniture, players |
| `player_joined` / `player_left` | Presence |
| `player_moved` / `player_stopped` | Position and facing |
| `player_skin` | Confirm a selection to the player and everyone in the room |
| `player_sitting` | Sit state, including which piece |
| `furniture_placed` / `furniture_removed` | Furniture changes, by uid |
| `furniture_used` | A piece changed state, e.g. the TV toggling |
| `npc_placed` / `npc_removed` | A player-placed NPC appeared or left |
| `tile_set` | A collision cell changed |
| `time_set` | Current hour and phase |
| `chat` | Chat message |
| `error` | Rejected intent |

`time_set` goes to every socket on a timer, including ones that have not joined. That
is intentional: the clock is shared world state, and the unjoined socket gets it too.

## Grid conventions

One `MAP_CELL` is 16px, defined as `MAP_CELL` in `shared/src/types.ts`, and
everything snaps to it: player positions, furniture anchors, and collision cells. An
earlier 32px grid meant a piece placed at cell (2,2) covered 64,64 rather than
32,32.

Player and furniture coordinates are sent as **pixels**; collision and furniture
anchors are stored as **cells**. `shared/src/collision.ts` has the conversions, plus
`cellBlocked`, `rectBlocked`, and `playerBlocked` for the movement checks.

## Lighting

`Darkness.ts` composites a light map onto a full-screen sprite. Lights are additive
with a falloff, so overlapping lights brighten rather than clip.

Accepted values are `CLEAR_R = 24` for a lit lamp and `DARK_R = 59` for ambient
darkness. Both are asserted in the smoke suite, so changing one without the other
fails a test rather than quietly washing the room out.

## Time

The world runs on phases rather than a real clock. `shared/src/time.ts` maps an hour
to a phase name. The server is the only thing that advances time, and it broadcasts
`time_set`, so every client agrees.

## Adding a protocol message

1. Add it to `shared/src/protocol.ts`. Both sides typecheck against this file, so a
   mismatch is a compile error rather than a silently ignored message.
2. Handle it in `server/src/index.ts`, including validation. Anything that mutates
   the world needs a `roomChanged` call so the change reaches disk.
3. Handle it in `client/src/network/messages.ts`.
4. Add an assertion to `server/smoke.mjs`. New protocol surface without a test is how
   the last few bugs stayed invisible.