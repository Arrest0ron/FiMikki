import { WorldGraph } from './world.js';
import { library } from './library.js';
import { loadImports } from './imports.js';
import { openProfiles, profileKey } from './profiles.js';
import { acceptStep } from './movement.js';
import { canPlaceFurniture, canPlaceNpc } from './placement.js';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer } from 'http';
import { readFileSync } from 'node:fs';
import {
  doorLanding, ROOMS, applyPaint, validPaint, FIRST_DREAM, generateDream, playerBlocked,
  STARTING_ROOM,
  FURNITURE,
  MAP_CELL,
  OPEN,
  playerCellAt,
  cloneCollision,
  cellBlocked, paintCollision,
  seatCell,
  standUpSpot,
  SECONDS_PER_GAME_HOUR,
  normaliseHour,
  nextPhaseHour,
  daylight,
  NPCS,
  createBrain,
  stepNpc,
  stepMsFor,
  cleanName,
  isSkinId,
  type ClientMessage,
  type ServerMessage,
  type Player,
  type Furniture,
  type RoomState,
  type NpcBrain,
} from '@fimikki/shared';
import { loadAll, watch, unwatch, markDirty, flush, highestFurnitureNumber, DATA_DIR } from './persistence.js';

/**
 * Overridable so a test run can have a server and a data directory of its own.
 *
 * 0 is meaningful rather than absent: it asks the OS for any free port, which is
 * how the suite avoids colliding with a dev server on 3000. So it is checked as a
 * number and not defaulted with `||`, which would read 0 as "unset".
 */
function parsePort(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return 3000;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    console.warn(`PORT="${value}" is not a usable port, falling back to 3000`);
    return 3000;
  }
  return n;
}

/**
 * Version and start time, reported to the client on join and printed at startup.
 *
 * Read from package.json rather than hardcoded here, so bumping the version in one
 * place is enough and the number on screen cannot drift from the package.
 */
const SERVER_VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).version;

/** When this process started. Changes on every restart, which is the point. */
const SERVER_STARTED_AT = Date.now();

const PORT = parsePort(process.env.PORT);
let furnitureUidCounter = 0;

const httpServer = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('FiMikki Server');
});

const wss = new WebSocketServer({ server: httpServer, maxPayload: 64 * 1024 });
// Reclaim players from half-open connections even when no close frame arrives.
const awaitingPong = new WeakSet<WebSocket>();
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (awaitingPong.has(ws)) ws.terminate();
    else if (ws.readyState === WebSocket.OPEN) {
      awaitingPong.add(ws);
      ws.ping();
    }
  }
}, 30_000);
heartbeat.unref();
wss.on('close', () => clearInterval(heartbeat));

const imported = loadImports();
const mapList = () => Array.from(imported.values(), ({id,name,image,width,height}) => ({id,name,image,width,height})).filter(m=>!graph.removed(m.id));
const profiles = openProfiles(DATA_DIR);
const players = new Map<string, Player>();
const roomFurniture = new Map<string, Furniture[]>();

for (const roomId of Object.keys(ROOMS)) {
  roomFurniture.set(roomId, []);
}

/**
 * Restores what players have changed. A room with no save keeps its authored grid
 * and starts empty, which is what every room does today because they all ship as
 * a blank canvas.
 *
 * The collision grid is written straight back onto the room definition rather than
 * kept alongside it, because everything downstream already reads `room.collision`
 * and a second copy would be a second thing to forget to update.
 */
for (const [roomId, save] of loadAll()) {
  const room = ROOMS[roomId];
  if (!room) continue;
  if (save.collision.length === room.height && save.collision[0]?.length === room.width) {
    room.collision = save.collision;
  }
  room.art = save.art;
  roomFurniture.set(roomId, save.furniture);
  // Starting above the saved numbers keeps a new piece from being handed a uid that
  // a loaded one already has.
  for (const piece of save.furniture) {
    const match = /^f_(\d+)$/.exec(piece.uid);
    if (match) furnitureUidCounter = Math.max(furnitureUidCounter, Number(match[1]));
  }
}

// A save could exist for a room the loader rejected, so the counter is taken from
// the directory as well and can only ever start higher than a file needs.
furnitureUidCounter = Math.max(furnitureUidCounter, highestFurnitureNumber());

/**
 * Every NPC in the world, keyed by its own id.
 *
 * Server-owned rather than derived from the room defs at send time, because an NPC
 * has private state (where it is walking to) that clients must not see: sending the
 * target would make its movement predictable, which defeats the point of wandering.
 *
 * Nothing is placed here at boot. NPCs are put down by players through the NPC menu,
 * like furniture, so the set is empty until somebody asks for one. That also means
 * they are not persisted: furniture survives a restart because it is part of the
 * room, whereas an NPC is a live thing someone dropped in and can pick back up.
 */
const npcs = new Map<string, NpcBrain>();

let npcCounter = 0;

/** The NPCs currently in a room, in the shape clients receive. */
function npcsInRoom(roomId: string): NpcBrain[] {
  return [...npcs.values()].filter((npc) => npc.roomId === roomId);
}

/** Strips the server-private fields, so nothing internal leaks onto the wire. */
function publicNpc(brain: NpcBrain) {
  return {
    id: brain.id,
    defId: brain.defId,
    roomId: brain.roomId,
    position: brain.position,
    home: { x: brain.homeCx * MAP_CELL, y: brain.homeCy * MAP_CELL },
    direction: brain.direction,
    moving: brain.moving,
  };
}

function publicNpcList(roomId: string) {
  return npcsInRoom(roomId).map(publicNpc);
}

/**
 * Advances every NPC by one step's worth of time.
 *
 * One interval for all of them rather than one timer each, so the whole world moves
 * on a single clock and the cost stays one pass over a handful of NPCs. The step is
 * driven off wall time rather than a frame count, so an NPC covers the same ground
 * per second regardless of how long the process was busy or how the timer drifted.
 */
const NPC_TICK_MS = 80;

let lastNpcTickAt = Date.now();

setInterval(() => {
  const now = Date.now();
  const delta = Math.min(now - lastNpcTickAt, 1000);
  lastNpcTickAt = now;

  if (!npcs.size) return;
  const occupied = new Set([...players.values()].map(player => player.roomId));
  for (const brain of [...npcs.values()]) {
    if (!occupied.has(brain.roomId)) continue;
    const def = NPCS[brain.defId];
    const room = ROOMS[brain.roomId];
    if (!def || !room) continue;

    const before = brain;
    const result = stepNpc(def, brain, room, roomFurniture.get(brain.roomId) ?? [], Math.random, delta);
    npcs.set(brain.id, result.brain);

    if (!result.moved && result.brain.moving === before.moving) continue;
    // Sent even when the cell did not change, because `moving` flipping is what
    // tells the client to stop or start the walk cycle. An NPC that arrives and
    // stands still is an event in its own right.
    broadcast(
      {
        type: 'npc_moved',
        npcId: result.brain.id,
        x: result.brain.position.x,
        y: result.brain.position.y,
        direction: result.brain.direction,
        moving: result.brain.moving,
      },
      result.brain.roomId
    );
  }
}, NPC_TICK_MS);

// The debounced writer reads the room's state at the moment it fires, not when the
// change was queued, so it has to be handed a way to read that state.
for (const roomId of Object.keys(ROOMS)) watchLayout(roomId);

const graph = new WorldGraph(DATA_DIR, imported, (id,x,y) =>
  ROOMS[id].collision[y]?.[x] === OPEN &&
  !playerBlocked(ROOMS[id],x*MAP_CELL,y*MAP_CELL,roomFurniture.get(id)));

const working = new WeakSet<WebSocket>();
async function studio(ws:WebSocket,msg:Extract<ClientMessage,{type:'library'|'previews'|'import_map'|'map_network'|'world_edit'}>) {
  try {
    if (msg.type==='world_edit') {
      if (msg.edit?.kind==='remove_map' && [...players.values()].some(p=>p.roomId===msg.edit.from))
        throw Error('Someone is still in this map. All players must leave before removal.');
      graph.edit(msg.revision,msg.edit);
      broadcast({type:'world',world:graph.snapshot()});
      sendTo(ws,{type:'studio_notice',message:msg.edit.kind==='remove_map' ? 'Map removed · Restore it in My rooms' :
        msg.edit.kind==='restore_map' ? 'Map restored' : 'World saved'});
      return;
    }
    if (working.has(ws)) {
      sendTo(ws,{type:'studio_notice',message:'Wait for the current page to finish',failed:true});
      return;
    }
    working.add(ws);
    try {
      if (msg.type==='library') {
        sendTo(ws,{type:'library',rows:await library('list')});
      } else if (msg.type==='previews') {
        sendTo(ws,{type:'previews',ids:msg.ids,images:await library('preview',msg.ids)});
      } else {
        let plan;
        if (msg.type==='map_network') {
          if (typeof msg.commit!=='boolean') throw Error('Choose scan or import');
          plan=await library(msg.commit?'network':'plan',[msg.start,msg.depth],
            (index,total,id)=>sendTo(ws,{type:'network_progress',index,total,id}));
          if (!msg.commit) {
            sendTo(ws,{type:'network_plan',committed:false,plan});
            return;
          }
        } else await library('import',[msg.id]);
        const raw = loadImports(true);
        for (const [id,map] of raw) {
          if (imported.has(id)) continue;
          imported.set(id,map);
          const save = loadAll([id]).get(id);
          if (save) {
            ROOMS[id].collision = save.collision;
            ROOMS[id].art = save.art;
          }
          roomFurniture.set(id,save?.furniture ?? []);
          watchLayout(id);
        }
        graph.refresh(raw);
        broadcast({type:'world',world:graph.snapshot()});
        if (msg.type==='map_network') sendTo(ws,{type:'network_plan',committed:true,plan});
        else sendTo(ws,{type:'studio_notice',message:'Added map '+msg.id,id:msg.id});
      }
    } finally { working.delete(ws); }
  } catch (error) {
    sendTo(ws,{type:'studio_notice',failed:true,message:error instanceof Error ? error.message : 'Studio unavailable'});
  }
}

function watchLayout(roomId: string) {
  watch(roomId, () => ({
    art: ROOMS[roomId]?.art ?? {},
    collision: ROOMS[roomId]?.collision ?? [],
    furniture: roomFurniture.get(roomId) ?? [],
  }));
}

// Materialize only destinations a player enters or restores from a profile.
function ensureRoom(id: string) {
  if (Object.prototype.hasOwnProperty.call(ROOMS, id)) return;
  const room = generateDream(id);
  if (!room) return;
  ROOMS[id] = room;
  const saved = loadAll([id]).get(id);
  if (saved) {
    room.collision = saved.collision;
    room.art = saved.art;
  }
  roomFurniture.set(id, saved?.furniture ?? []);
  watchLayout(id);
}

// Keep only occupied dreams and those waiting on a save or holding live NPCs.
setInterval(() => {
  const busy = new Set([...players.values(), ...npcs.values()].map(actor => actor.roomId));
  for (const [id, room] of Object.entries(ROOMS)) {
    if (!room.dream || busy.has(id) || !unwatch(id)) continue;
    roomFurniture.delete(id);
    delete ROOMS[id];
  }
}, 30_000).unref();

function roomChanged(roomId: string): void {
  markDirty(roomId);
}

/**
 * The clock is server-owned so every client agrees on the time of day. Clients
 * extrapolate between broadcasts for smoothness, so this is only published when
 * it has drifted enough to be worth a message.
 */
const STARTING_HOUR = 8;
const BROADCAST_STEP_HOURS = 0.25;
let timeOfDay = STARTING_HOUR;
let lastBroadcastHour = STARTING_HOUR;

function publishTime(force: boolean) {
  // Distance travelled since the last publish, taking the short way round 24h.
  let diff = normaliseHour(timeOfDay - lastBroadcastHour);
  if (diff > 12) diff = 24 - diff;
  if (!force && diff < BROADCAST_STEP_HOURS) return;
  lastBroadcastHour = timeOfDay;
  // Normalised on the way out. `nextPhaseHour` answers midnight as 24, which is
  // the same instant as 0 but outside the [0, 24) range the clock documents and
  // clients rely on, so an hour of 24 would otherwise go out on the wire.
  const hour = normaliseHour(timeOfDay);
  broadcast({ type: 'time_set', hour, phase: daylight(hour).name });
}

/**
 * Sends to every open socket, optionally narrowed to one room and/or with a
 * single socket left out.
 *
 * The exclusion matters for `player_left` on a door transition: the player is
 * still registered in the room they are leaving at that moment, so without
 * `except` they are told they left, drop themselves from their own player list
 * and have their sprite torn down, only for the `room_state` that follows to
 * put them back. That reads as the character blinking out of existence.
 */
function broadcast(message: ServerMessage, roomId?: string, except?: WebSocket) {
  const data = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client === except) return;
    if (client.readyState === WebSocket.OPEN) {
      if (roomId) {
        const player = getClientPlayer(client);
        if (player && player.roomId === roomId) {
          client.send(data);
        }
      } else {
        client.send(data);
      }
    }
  });
}

function sendTo(ws: WebSocket, message: ServerMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function getClientPlayer(ws: WebSocket): Player | undefined {
  const pid = clientPlayerMap.get(ws);
  if (!pid) return undefined;
  return players.get(pid);
}

/**
 * Stands a seated player up and tells the room. Movement is the only exit from
 * the seated pose, so it rides along with move/stop rather than needing a second
 * message. No-ops when they were not sitting, to avoid waking the room on every
 * step of a normal walk.
 *
 * Rising off a piece also repositions the player, because they are pinned inside
 * the footprint and may be standing on a cell that is solid. A floor sit has
 * nowhere to step to and only turns them around.
 */
function standUpIfSeated(player: Player) {
  if (!player.sitting) return;
  const seatUid = player.seatUid;
  player.sitting = false;
  player.seatUid = undefined;

  let x = player.position.x;
  let y = player.position.y;
  let facing = player.direction;

  if (seatUid) {
    const room = ROOMS[player.roomId];
    const piece = (roomFurniture.get(player.roomId) || []).find((f) => f.uid === seatUid);
    const def = piece && FURNITURE[piece.defId];
    if (room && piece && def?.seat) {
      const cell = seatCell(piece, def)!;
      const spot = standUpSpot(room, roomFurniture.get(player.roomId) || [], cell.cx, cell.cy, def.seat.facing);
      x = spot.x;
      y = spot.y;
      facing = spot.facing;
      player.position = { x, y };
      player.direction = facing;
    }
  }

  broadcast(
    { type: 'player_sitting', playerId: player.id, sitting: false, direction: player.direction, x, y },
    player.roomId
  );
}

const DIRECTIONS: ReadonlySet<string> = new Set(['up', 'down', 'left', 'right']);

/**
 * Messages arrive as untyped JSON, so the `ClientMessage` annotation is a cast
 * and not a guarantee. A direction that is not one of the four would otherwise
 * be stored and broadcast, and every client looks its facing up in `DIR_MAP`,
 * finds nothing, and stops drawing that player entirely. Cheap to reject here
 * rather than let one bad packet freeze somebody's sprite for everyone.
 */
function isDirection(value: unknown): value is Player['direction'] {
  return typeof value === 'string' && DIRECTIONS.has(value);
}

/** Narrowing for the numeric fields a client can send as anything at all. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sendSnapshot(ws: WebSocket, roomId: string, arrivalMusic?:RoomState['arrivalMusic']) {
  sendTo(ws, {
    type: 'room_state',
    state: {...roomStateOf(roomId),arrivalMusic},
    players: Array.from(players.values()).filter(p => p.roomId === roomId),
    npcs: publicNpcList(roomId),
  });
}

function roomStateOf(roomId: string): RoomState {
  const room = ROOMS[roomId];
  return {
    roomId,
    imported: imported.get(roomId),
    furniture: roomFurniture.get(roomId) || [],
    art: room?.art ?? {},
    collision: room ? cloneCollision(room) : [],
  };
}

/**
 * Moves a player into `targetRoomId` at a cell, telling the room they left that
 * they have gone and the room they arrived in that they are here.
 *
 * Shared by the doors and the pinch, because the bookkeeping around the move is
 * the part that is easy to get subtly wrong and tedious to get wrong twice.
 */
function relocatePlayer(
  ws: WebSocket,
  player: Player,
  targetRoomId: string,
  gridX: number,
  gridY: number,
  arrivalMusic?:RoomState['arrivalMusic']
) {
  if (graph.removed(targetRoomId)) return;
  ensureRoom(targetRoomId);
  const target = ROOMS[targetRoomId];
  if (!target) return;
  if (playerBlocked(target, gridX * MAP_CELL, gridY * MAP_CELL, roomFurniture.get(targetRoomId))) {
    sendTo(ws, { type: 'error', message: 'The room entrance is blocked.' });
    return;
  }
  // Told to the room they are leaving, but not to themselves: they are still
  // registered as being in it here, so a plain broadcast would make them delete
  // their own sprite just before it is restored by room_state.
  broadcast({ type: 'player_left', playerId: player.id }, player.roomId, ws);
  player.roomId = targetRoomId;
  player.position = { x: gridX * MAP_CELL, y: gridY * MAP_CELL };
  // Any of these moves implies standing up, and a client is not trusted to have
  // sent whatever clears the old state first.
  player.sitting = false;
  // The seat belonged to a piece in the room being left, so it cannot survive the
  // move. Left set, it would send the next stand-up looking for a piece that is no
  // longer in the room with them.
  player.seatUid = undefined;
  // ...and implies they stopped. Arriving is the end of the step that walked them
  // in, and the client deliberately never sends a `stop` for it because the
  // room_state reply resets its own `reportedMoving`. Without this the arrival
  // entry still claims `moving`, everyone in the new room animates them walking on
  // the spot forever, and the server agrees with them.
  player.moving = false;
  // Set before the two sends below, which both hand out this same object, so the
  // arriving sprite faces the right way for every client rather than only the one
  // that moved.
  player.direction = ROOMS[targetRoomId]?.facing ?? 'down';

  sendSnapshot(ws, targetRoomId,arrivalMusic);
  broadcast({ type: 'player_joined', player }, targetRoomId, ws);
}

// Advances the shared clock. Clients extrapolate in between, so this only has to
// publish often enough to stop drift accumulating.
let lastTickAt = Date.now();
setInterval(() => {
  const now = Date.now();
  const elapsedHours = (now - lastTickAt) / 1000 / SECONDS_PER_GAME_HOUR;
  lastTickAt = now;
  timeOfDay = normaliseHour(timeOfDay + elapsedHours);
  publishTime(false);
}, 1000);

const clientPlayerMap = new Map<WebSocket, string>();

const owners = new Map<string, WebSocket>();
const keys = new WeakMap<WebSocket, string>();

function savePlayer(ws: WebSocket, player: Player) {
  try {
    profiles.persist(player);
  } catch (error) {
    console.error('Player save failed', error);
    sendTo(ws, { type: 'error', message: 'Could not save your progress.' });
  }
}

function leave(ws: WebSocket) {
  const player = getClientPlayer(ws);
  if (!player) return;
  savePlayer(ws, player);
  players.delete(player.id);
  clientPlayerMap.delete(ws);
  const key = keys.get(ws);
  if (key && owners.get(key) === ws) owners.delete(key);
  keys.delete(ws);
  broadcast({ type: 'player_left', playerId: player.id }, player.roomId, ws);
}

wss.on('connection', (ws) => {
  const playerId = crypto.randomUUID();
  console.log(`Client connected: ${playerId}`);

  ws.on('pong', () => awaitingPong.delete(ws));
  ws.on('error', (err) => console.warn('Socket error:', err.message));
  ws.on('message', (data) => {
    try {
      if (ws.readyState !== WebSocket.OPEN) return;
      const message: ClientMessage = JSON.parse(data.toString());
      if (!message || typeof message.type !== 'string') return;
      if (message.type !== 'join' && message.type !== 'leave' &&
          message.roomId !== undefined && message.roomId !== players.get(playerId)?.roomId) return;
      handleMessage(ws, playerId, message);
      const player = players.get(playerId);
      if (player) savePlayer(ws, player);
    } catch (err) {
      // A JSON parse error may include part of the private join message.
      if (err instanceof SyntaxError) return;
      console.error('Could not process player command', err);
      sendTo(ws, { type: 'error', message: 'Could not process player command.' });
    }
  });

  ws.on('close', () => {
    leave(ws);
    console.log(`Client disconnected: ${playerId}`);
  });
});

function handleMessage(ws: WebSocket, playerId: string, message: ClientMessage) {
  switch (message.type) {
    case 'join': {
      // A repeated join on the same connection refreshes the snapshot.
      const existing = players.get(playerId);
      if (existing) {
        sendSnapshot(ws, existing.roomId);
        sendTo(ws, { type: 'time_set', hour: normaliseHour(timeOfDay), phase: daylight(timeOfDay).name });
        break;
      }

      const key = profileKey(message.token);
      if (message.token !== undefined && !key) {
        sendTo(ws, { type: 'error', message: 'Invalid player token.' });
        return;
      }
      if (key) {
        const previous = owners.get(key);
        if (previous) {
          leave(previous);
          previous.close(4001, 'Player opened in another tab');
        }
      }
      const player = profiles.restore(playerId, message, key, roomFurniture, ensureRoom,id=>graph.removed(id));
      if (key) {
        owners.set(key, ws);
        keys.set(ws, key);
      }
      players.set(playerId, player);
      clientPlayerMap.set(ws, playerId);

      sendTo(ws, {
        type: 'welcome', maps:mapList(),
        playerId,
        roomId: player.roomId,
        spawnX: player.position.x,
        spawnY: player.position.y,
        serverStartedAt: SERVER_STARTED_AT,
        version: SERVER_VERSION,
      });
      sendTo(ws,{type:'world',world:graph.snapshot()});
      sendSnapshot(ws, player.roomId);
      sendTo(ws, { type: 'time_set', hour: normaliseHour(timeOfDay), phase: daylight(timeOfDay).name });
      // Not echoed to the joiner: their own snapshot above already lists them, so
      // a second copy of the same player just re-points `localPlayer` at a
      // different object for no gain. This also makes one join produce exactly
      // one broadcast, which the reconnect path depends on.
      broadcast({ type: 'player_joined', player }, player.roomId, ws);
      break;
    }

    case 'move': {
      const player = players.get(playerId);
      if (!player) return;
      const room = ROOMS[player.roomId];

      if (!isFiniteNumber(message.x) || !isFiniteNumber(message.y) || !isDirection(message.direction)) {
        sendTo(ws, { type: 'error', message: 'Malformed move' });
        return;
      }

      const blockers = roomFurniture.get(player.roomId) ?? [];
      if (!room || !acceptStep(player, message, room, blockers)) {
        player.moving = false;
        standUpIfSeated(player);
        sendTo(ws, {
          type: 'player_moved', correction: true,
          playerId,
          x: player.position.x,
          y: player.position.y,
          direction: player.direction,
        });
        broadcast({ type: 'player_stopped', playerId, direction: player.direction }, player.roomId);
        return;
      }
      standUpIfSeated(player);
      player.position = { x: message.x, y: message.y };
      player.direction = message.direction;
      player.moving = true;
      broadcast({ type: 'player_moved', playerId, x: message.x, y: message.y, direction: message.direction }, player.roomId);
      break;
    }

    case 'stop': {
      const player = players.get(playerId);
      if (!player) return;
      if (!isDirection(message.direction)) {
        sendTo(ws, { type: 'error', message: 'Malformed stop' });
        return;
      }
      standUpIfSeated(player);
      player.direction = message.direction;
      player.moving = false;
      broadcast({ type: 'player_stopped', playerId, direction: message.direction }, player.roomId);
      break;
    }

    case 'sit': {
      const player = players.get(playerId);
      if (!player) return;

      // Standing up is routed through the shared helper so a player rising off a
      // piece also gets repositioned off it. Sending `sitting: false` for a floor
      // sit stays a no-op there, so the two cases need no special casing.
      if (typeof message.sitting !== 'boolean') return;
      if (!message.sitting) {
        standUpIfSeated(player);
        return;
      }

      if (player.sitting) return;

      player.sitting = true;
      // A floor sit has no piece to sit on, so clear any stale seat reference.
      player.seatUid = undefined;
      // Sitting is a stationary pose, so a seated player is not "moving". Tell
      // the room explicitly or remote clients keep animating a walk cycle.
      if (player.moving) {
        player.moving = false;
        broadcast({ type: 'player_stopped', playerId, direction: player.direction }, player.roomId);
      }
      broadcast(
        {
          type: 'player_sitting',
          playerId,
          sitting: true,
          direction: player.direction,
          x: player.position.x,
          y: player.position.y,
        },
        player.roomId
      );
      break;
    }

    case 'chat': {
      const player = players.get(playerId);
      if (!player) return;
      if (typeof message.text !== 'string') return;
      const text = message.text.slice(0, 200);
      if (text.length === 0) return;
      // The name rides along so a chat log stays readable after the sender leaves.
      broadcast({ type: 'chat', playerId, name: player.name, text }, player.roomId);
      break;
    }

    case 'set_skin': {
      const player = players.get(playerId);
      if (!player) return;
      if (!isSkinId(message.skin)) {
        sendTo(ws, { type: 'error', message: 'Unknown skin' });
        return;
      }
      player.skin = message.skin;
      broadcast({ type: 'player_skin', playerId, skin: player.skin }, player.roomId);
      break;
    }

    case 'set_name': {
      const player = players.get(playerId);
      if (!player) return;
      const name = cleanName(message.name);
      if (!name || name === player.name) return;
      player.name = name;
      // Room-wide, so everyone else's name tag updates, and sent to the sender too
      // rather than echoed: a rename is not worth a second message on their client.
      broadcast({ type: 'player_renamed', playerId, name }, player.roomId);
      break;
    }

    case 'place_furniture': {
      const player = players.get(playerId);
      if (!player) return;
      const pieces = roomFurniture.get(player.roomId) ?? [];
      if (!Number.isFinite(message.rotation) || !canPlaceFurniture(
        players.values(), pieces, player.roomId, message.defId, message.gridX, message.gridY
      )) {
        sendTo(ws, { type: 'error', message: 'Cannot place here' });
        return;
      }
      const def = FURNITURE[message.defId];
      // A piece with only one sprite declares the direction it faces, and that
      // direction is the art. Rotating it would produce a TV pointing at a wall
      // with no second sprite to draw, so the stored rotation is normalised rather
      // than trusted from the client.
      const rotation = def?.facing ? 0 : message.rotation;
      const furniture: Furniture = {
        uid: `f_${++furnitureUidCounter}`,
        defId: message.defId,
        gridX: message.gridX,
        gridY: message.gridY,
        rotation,
      };
      const list = roomFurniture.get(player.roomId) || [];
      list.push(furniture);
      roomFurniture.set(player.roomId, list);
      broadcast({ type: 'furniture_placed', furniture }, player.roomId);
      roomChanged(player.roomId);
      break;
    }

    case 'remove_furniture': {
      const player = players.get(playerId);
      if (!player) return;
      const list = roomFurniture.get(player.roomId) || [];
      const idx = list.findIndex((f) => f.uid === message.uid);
      if (idx === -1) return;
      const removed = list.splice(idx, 1)[0];
      roomFurniture.set(player.roomId, list);
      broadcast({ type: 'furniture_removed', uid: message.uid }, player.roomId);
      roomChanged(player.roomId);

      // Removing a piece someone is sitting on has to stand them up, or they
      // stay pinned to a seat that is no longer in the room and every later move
      // is validated against a footprint that is gone.
      for (const other of players.values()) {
        if (other.roomId !== player.roomId) continue;
        if (other.seatUid !== removed.uid) continue;
        standUpIfSeated(other);
      }
      break;
    }

    case 'place_npc': {
      const player = players.get(playerId);
      if (!player) return;
      const pieces = roomFurniture.get(player.roomId) ?? [];
      if (!canPlaceNpc(
        players.values(), pieces, npcsInRoom(player.roomId),
        player.roomId, message.defId, message.gridX, message.gridY
      )) {
        sendTo(ws, { type: 'error', message: 'Cannot place NPC here' });
        return;
      }
      const def = NPCS[message.defId];
      const id = `npc_${++npcCounter}`;
      const brain = createBrain(
        def,
        { defId: message.defId, gridX: message.gridX, gridY: message.gridY },
        player.roomId,
        id,
        Math.random
      );
      npcs.set(id, brain);
      // Sent to the room including the placer, so the person who dropped it sees it
      // appear rather than having to re-enter the room to find out.
      broadcast({ type: 'npc_placed', npc: publicNpc(brain) }, player.roomId);
      break;
    }

    case 'remove_npc': {
      const player = players.get(playerId);
      if (!player) return;
      const brain = npcs.get(message.npcId);
      if (!brain || brain.roomId !== player.roomId) return;
      npcs.delete(message.npcId);
      broadcast({ type: 'npc_removed', npcId: message.npcId }, player.roomId);
      break;
    }

    case 'interact': {
      const player = players.get(playerId);
      if (!player) return;
      const list = roomFurniture.get(player.roomId) || [];
      const furniture = list.find((f) => f.uid === message.furnitureUid);
      if (!furniture) return;
      const def = FURNITURE[furniture.defId];
      if (!def || !def.interactive) return;

      // Using something means standing next to it. Without this a client could
      // name any uid in the room and use a piece on the far side of the map, or
      // seat itself somewhere it could never have walked to.
      const { cx, cy } = playerCellAt(player.position.x, player.position.y);
      const reachesPiece =
        (cx >= furniture.gridX - 1 && cx <= furniture.gridX + def.width)
        && (cy >= furniture.gridY - 1 && cy <= furniture.gridY + def.height);
      if (!reachesPiece) {
        sendTo(ws, { type: 'error', message: 'Too far away' });
        return;
      }

      const room = ROOMS[player.roomId];
      if (!room) return;

      if (def.seat) {
        // Seating is not a walk, so it bypasses collision: the seat may well be
        // inside a solid piece, which is the whole point of a bed. It is still
        // inside the room, so a placement outside the map cannot seat anyone.
        const cell = seatCell(furniture, def)!;
        if (cellBlocked(room, cell.cx, cell.cy)) return;

        for (const other of players.values()) {
          if (other !== player && other.roomId === player.roomId && other.seatUid === furniture.uid) {
            sendTo(ws, { type: 'error', message: 'Seat already occupied' });
            return;
          }
        }
        player.sitting = true;
        player.seatUid = furniture.uid;
        player.direction = def.seat.facing;
        player.position = { x: cell.cx * MAP_CELL, y: cell.cy * MAP_CELL };
        if (player.moving) {
          player.moving = false;
          broadcast({ type: 'player_stopped', playerId, direction: player.direction }, player.roomId);
        }
        broadcast(
          {
            type: 'player_sitting',
            playerId,
            sitting: true,
            direction: player.direction,
            seatUid: furniture.uid,
            x: player.position.x,
            y: player.position.y,
          },
          player.roomId
        );
        break;
      }

      furniture.state = furniture.state ? undefined : 'active';
      broadcast({ type: 'furniture_used', uid: furniture.uid, state: furniture.state || '' }, player.roomId);
      break;
    }

    case 'use_door': {
      const player = players.get(playerId);
      if (!player) return;
      const room = ROOMS[player.roomId];
      if (!room) return;
      const door = room.doors.find((d) => d.id === message.doorId);
      if (!door) return;

      // Only imported action doors permit interaction from adjacent floor.
      const standingCx = player.position.x / MAP_CELL;
      const standingCy = player.position.y / MAP_CELL;
      const onDoor =
        standingCx >= door.gridX && standingCx < door.gridX + door.width
        && standingCy >= door.gridY && standingCy < door.gridY + door.height;
      const adjacent = door.interact && Math.abs(standingCx-door.gridX)+Math.abs(standingCy-door.gridY)===1;
      if (!onDoor && !adjacent) return;
      const facing=adjacent ? (door.gridX>standingCx?'right':door.gridX<standingCx?'left':
        door.gridY>standingCy?'down':'up') : player.direction;
      const landing=doorLanding(door,facing);
      if (!landing) return;
      relocatePlayer(ws, player, door.targetRoomId, landing[0], landing[1],
        imported.get(room.id)?.music?.routes[door.id] ?? {});
      break;
    }

    case 'world_edit':
    case 'library':
    case 'previews':
    case 'map_network':
    case 'import_map':
      if (players.has(playerId)) void studio(ws,message);
      break;

    case 'visit_map': {
      const player = players.get(playerId);
      if (graph.removed(message.mapId)) {
        sendTo(ws,{type:'error',message:'This map was removed from the world.'});
        return;
      }
      const map = imported.get(message.mapId);
      if (player && map) relocatePlayer(ws, player, map.id, map.spawnX, map.spawnY);
      break;
    }

    case 'enter_dream': {
      const player = players.get(playerId);
      if (player && player.roomId === STARTING_ROOM) relocatePlayer(ws, player, FIRST_DREAM, 10, 10);
      break;
    }

    case 'pinch': {
      const player = players.get(playerId);
      if (!player) return;
      const home = ROOMS[STARTING_ROOM];
      if (!home) return;

      // Pinching while already standing on the spawn is a no-op rather than a
      // round trip. Sending the room state regardless would make the client fade
      // out and back in for a move that changes nothing, which reads as a glitch.
      if (
        player.roomId === STARTING_ROOM
        && player.position.x === home.spawnX * MAP_CELL
        && player.position.y === home.spawnY * MAP_CELL
      ) {
        break;
      }

      relocatePlayer(ws, player, STARTING_ROOM, home.spawnX, home.spawnY);
      break;
    }

    case 'paint': {
      const player = players.get(playerId);
      if (!player) return;
      const room = ROOMS[player.roomId];
      if (!room || !validPaint(room, message)) return;
      const { layer, cx, cy, tile } = message;
      applyPaint(room, message);
      broadcast({ type: 'painted', roomId: room.id, layer, cx, cy, tile }, room.id);
      roomChanged(room.id);
      break;
    }

    case 'set_tile': {
      const player = players.get(playerId);
      if (!player) return;
      const room = ROOMS[player.roomId];
      if (!room) return;
      if (!Number.isInteger(message.cx) || !Number.isInteger(message.cy) || typeof message.blocked !== 'boolean') return;
      if (message.cx < 0 || message.cy < 0 || message.cx >= room.width || message.cy >= room.height) return;
      if (message.blocked && (room.dream || imported.has(room.id) || room.doors.some(d=>/^(branch|custom)_/.test(d.id))) && (
        (message.cx === room.spawnX && message.cy === room.spawnY) ||
        room.doors.some(d => d.gridX === message.cx && d.gridY === message.cy)
      )) {
        sendSnapshot(ws, room.id);
        sendTo(ws, { type: 'error', message: 'Keep gates and arrivals clear' });
        return;
      }
      paintCollision(room,message.cx,message.cy,message.blocked);
      const touch=room.doors.find(d=>d.touch && d.gridX===message.cx && d.gridY===message.cy);
      if (touch && touch.interact && !message.blocked) {
        touch.interact=false;
        broadcast({type:'world',world:graph.snapshot()});
      }
      broadcast(
        { type: 'tile_set', roomId: player.roomId, cx: message.cx, cy: message.cy, blocked: message.blocked },
        player.roomId
      );
      roomChanged(player.roomId);
      break;
    }

    case 'skip_time': {
      // These move the one clock everybody shares, so they are only honoured for
      // a socket that actually has a player. Otherwise a connection that never
      // joined could still wind the world's time.
      if (!players.has(playerId)) return;
      timeOfDay = nextPhaseHour(timeOfDay);
      publishTime(true);
      break;
    }

    case 'advance_time': {
      if (!players.has(playerId)) return;
      // Clamped to a sane step so a malformed or hostile client cannot jump the
      // shared clock days at once for everyone else in the room.
      if (!Number.isFinite(message.hours)) break;
      const hours = Math.max(-24, Math.min(24, message.hours));
      // A zero step is a no-op, so do not wake every client to be told nothing.
      if (hours === 0) break;
      timeOfDay = normaliseHour(timeOfDay + hours);
      publishTime(true);
      break;
    }

    case 'leave': {
      leave(ws);
      break;
    }
  }
}

/**
 * Pending saves are flushed on the way out, so the last edit before a shutdown is
 * not the one that gets lost. `exit` is covered as well as the signals because a
 * debounced write that has not fired yet would otherwise go with the process, and
 * `exit` still allows synchronous work.
 */
let flushed = false;
function flushOnce(): void {
  if (flushed) return;
  flushed = true;
  flush();
  for (const [ws, id] of clientPlayerMap) {
    const player = players.get(id);
    if (player) savePlayer(ws, player);
  }
  profiles.close();
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    flushOnce();
    process.exit(0);
  });
}
process.on('exit', flushOnce);

httpServer.listen({ port: PORT, host: process.env.FIMIKKI_HOST }, () => {
  // The bound port rather than PORT, so PORT=0 works: the OS picks a free port and
  // a test can read it back from this line instead of guessing one that might be
  // taken.
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : PORT;

  const rooms = Object.keys(ROOMS).length;
  // Spread the Map, not Object.keys: the furniture lives in a Map's entries rather
  // than as own properties, so Object.keys on one is always empty and this would
  // report a blank room while the room was in fact fully restored.
  const saved = [...roomFurniture.values()].filter((list) => list.length > 0).length;

  console.log(
    `FiMikki server v${SERVER_VERSION} running on http://localhost:${port}`
  );
  console.log(`started at ${new Date(SERVER_STARTED_AT).toISOString()}`);
  console.log(`data directory: ${DATA_DIR}`);
  console.log(
    saved > 0
      ? `restored saved layout for ${saved} of ${rooms} rooms`
      : `no saved layout yet, all ${rooms} rooms start blank`
  );
});
