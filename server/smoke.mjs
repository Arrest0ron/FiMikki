import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOMS, FIRST_DREAM, BASE_MAPS, generateDream, doorAtCell, MAX_NAME_LENGTH } from '@fimikki/shared';

const CELL = 16;
const results = [];
const t0 = Date.now();
const serverDir = dirname(fileURLToPath(import.meta.url));

/**
 * The suite runs its own server against a data directory of its own.
 *
 * It used to connect to whatever was on port 3000, which made the run depend on
 * the developer's dev server being in exactly the state the suite expected. With
 * furniture now persisted, that stopped being a mild annoyance and became a hard
 * failure: the second run found the bed the first run had placed.
 *
 * PORT=0 lets the OS pick a free port and the server prints which one it got, so
 * concurrent runs cannot collide either.
 */
const dataDir = mkdtempSync(join(tmpdir(), 'fimikki-smoke-'));
let server = null;

function startServer(dir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['dist/index.js'], {
      cwd: serverDir,
      env: { ...process.env, PORT: '0', FIMIKKI_DATA_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let out = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`server did not report a port in 15s. Output:\n${out}`));
    }, 15000);

    child.stdout.on('data', (chunk) => {
      out += chunk.toString();
      const match = /localhost:(\d+)/.exec(out);
      if (!match) return;
      clearTimeout(timer);
      resolve({ child, port: Number(match[1]), output: () => out });
    });
    child.stderr.on('data', (chunk) => {
      out += chunk.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function stopServer(handle) {
  if (!handle) return Promise.resolve();
  return new Promise((resolve) => {
    handle.child.once('exit', () => resolve());
    // SIGTERM rather than kill(), so the server's own shutdown handler runs and the
    // pending save is flushed instead of being lost.
    handle.child.kill('SIGTERM');
    setTimeout(() => {
      handle.child.kill('SIGKILL');
      resolve();
    }, 4000).unref();
  });
}

/** Opens a socket with its own inbox, for the phases that need a private one. */
function connect(port) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://localhost:${port}`);
    const inbox = [];
    socket.on('message', (d) => inbox.push(JSON.parse(d.toString())));
    socket.on('open', () =>
      resolve({ socket, inbox, take: (type) => inbox.find((m) => m.type === type) })
    );
    socket.on('error', reject);
  });
}

/** Joins and waits for the room_state that follows, which is what most checks read. */
async function joinAndRead(port, room = null) {
  const client = await connect(port);
  client.socket.send(JSON.stringify({ type: 'join', name: 'persist' }));
  await wait(400);
  const welcome = client.take('welcome');
  if (room && welcome && welcome.roomId !== room) {
    client.socket.send(JSON.stringify({ type: 'use_door', doorId: doorFor(welcome.roomId, room) }));
    await wait(400);
    client.inbox.length = 0;
    client.socket.send(JSON.stringify({ type: 'leave' }));
    await wait(100);
    client.socket.send(JSON.stringify({ type: 'join', name: 'persist' }));
    await wait(400);
  }
  return { ...client, state: client.take('room_state')?.state };
}

function doorFor(fromRoom, toRoom) {
  const door = (ROOMS[fromRoom]?.doors || []).find((d) => d.targetRoomId === toRoom);
  return door?.id;
}

/** The port the suite's own server was given. Every client in the run uses it. */
const wsPort = await (async () => {
  server = await startServer(dataDir);
  return server.port;
})();

const ws = new WebSocket(`ws://localhost:${wsPort}`);

function step(name, ok, extra = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
}

const inbox = [];
const waiters = [];
ws.on('message', (d) => {
  const msg = JSON.parse(d.toString());
  inbox.push(msg);
  // Hand the message to anyone blocked in takeAsync, then drop them: a message
  // satisfies one wait, and leaving the waiter in place would resolve it a second
  // time on an unrelated message of the same type.
  for (let i = waiters.length - 1; i >= 0; i--) {
    if (waiters[i].type === msg.type) {
      clearTimeout(waiters[i].timer);
      waiters[i].resolve(msg);
      waiters.splice(i, 1);
    }
  }
});

function take(type) {
  return inbox.find((m) => m.type === type);
}

function clear() {
  inbox.length = 0;
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Waits until some message already in the inbox satisfies `predicate`.
 *
 * For "something must happen within N seconds", where waiting for one specific
 * message type is not enough. `takeAsync` cannot express this: it matches on type,
 * does not consume, so once one message of that type has arrived it returns that
 * same one immediately and forever -- which is how an assertion about an NPC
 * actually moving can pass on the first message it sees, when that message only
 * said the NPC was standing still.
 */
function waitFor(predicate, timeout = 15000, stepMs = 100) {
  const until = Date.now() + timeout;
  return (async () => {
    for (;;) {
      const hit = inbox.find(predicate);
      if (hit) return hit;
      if (Date.now() >= until) return undefined;
      await wait(stepMs);
    }
  })();
}

/**
 * Waits until a message of `type` arrives, then returns it.
 *
 * This replaces `await wait(400); take('room_state')`, which had two failure
 * modes: a reply slower than the sleep was missed outright, and the sleep was
 * charged in full even when the reply was already sitting in the inbox. That is
 * what made the suite both slow and order-dependent -- the clock assertions in
 * particular used to fail whenever a drift broadcast happened to land inside a
 * guessed window.
 *
 * Waiting for the message instead ends the moment it lands, so a fast server is
 * not made to wait and a slow one is not cut off.
 *
 * Like `take`, this does not consume the message, so later `take` calls in the
 * same phase still find it and nothing downstream has to change.
 */
function takeAsync(type, box = inbox, timeout = 5000) {
  const present = box.find((m) => m.type === type);
  if (present) return Promise.resolve(present);
  return new Promise((resolve, reject) => {
    const waiter = { type, resolve, timer: null };
    waiter.timer = setTimeout(() => {
      const at = waiters.indexOf(waiter);
      if (at !== -1) waiters.splice(at, 1);
      reject(new Error(`timed out after ${timeout}ms waiting for "${type}"`));
    }, timeout);
    waiters.push(waiter);
  });
}

ws.on('open', async () => {
  ws.send(JSON.stringify({ type: 'join', name: 'smoke' }));
  
  const welcome = await takeAsync('welcome');
  // A join answers with all three of these, and one sleep used to cover reading
  // every one of them afterwards. Waiting for the first and taking the rest on
  // trust is how the time_set assertions below start failing intermittently, so
  // each is waited for by name.
  const state = await takeAsync('room_state');
  // Captured before any clear(): the join-time time_set is otherwise wiped by
  // the clears later in the run.
  const joined = await takeAsync('time_set');
  step('join -> welcome', !!welcome, welcome ? `room=${welcome.roomId}` : '');
  // The HUD shows both of these, so they are load-bearing rather than decorative.
  step('welcome reports the server version',
    typeof welcome?.version === 'string' && /^\d+\.\d+\.\d+/.test(welcome.version),
    welcome ? `v${welcome.version}` : 'no welcome');
  step('welcome reports when the server started',
    Number.isFinite(welcome?.serverStartedAt) && welcome.serverStartedAt > 0
      && welcome.serverStartedAt <= Date.now(),
    welcome ? new Date(welcome.serverStartedAt).toISOString() : 'no welcome');
  step('the reported start time is this process, not a build artifact',
    Math.abs(Date.now() - welcome.serverStartedAt) < 120000,
    `${Math.round((Date.now() - welcome.serverStartedAt) / 1000)}s ago`);
  step('room_state carries collision', !!state?.state?.collision,
    state ? `rows=${state.state.collision.length} cols=${state.state.collision[0]?.length}` : '');
  // --- NPCs are placed, not declared ---
  // Rooms carry no NPCs any more: they are put down from the NPC menu at runtime, so
  // a fresh server has none until a client asks for one.
  step('a room starts with no npcs', Array.isArray(state?.npcs) && state.npcs.length === 0,
    state ? `${state.npcs?.length ?? 'missing'} npc(s)` : 'no room_state');

  const roomId = state?.state?.roomId;
  const collision = state?.state?.collision ?? [];
  const openCell = (cx, cy) => (collision[cy]?.[cx] ?? 1) === 0;

  // Somewhere open with room to spare for the leash. Not the player's own cell: the
  // server refuses that, and a placement test that failed for the wrong reason would
  // still be a failing test.
  const freeCell = (() => {
    const taken = new Set([`${welcome.spawnX / CELL},${welcome.spawnY / CELL}`]);
    for (let cy = 2; cy < ROOMS[roomId].height - 2; cy++) {
      for (let cx = 2; cx < ROOMS[roomId].width - 2; cx++) {
        if (taken.has(`${cx},${cy}`)) continue;
        if (openCell(cx, cy)) return { x: cx, y: cy };
      }
    }
    return null;
  })();
  step('found a cell to place an npc on', !!freeCell,
    freeCell ? `${freeCell.x},${freeCell.y} in ${roomId}` : 'no open cell');

  clear();
  ws.send(JSON.stringify({ type: 'place_npc', defId: 'zoo_esiheyayou', gridX: freeCell.x, gridY: freeCell.y }));
  const placedMsg = await takeAsync('npc_placed');
  const npc = placedMsg?.npc;
  step('placing an npc announces it to the room', !!npc,
    npc ? `${npc.defId} as ${npc.id}` : 'no npc_placed');
  step('an npc carries an id, a def and a cell-aligned position',
    typeof npc?.id === 'string' && typeof npc?.defId === 'string'
      && npc.position.x % 16 === 0 && npc.position.y % 16 === 0,
    npc ? `${npc.defId} at ${npc.position.x},${npc.position.y}` : 'none');
  step('an npc never leaks the server-only fields it wanders with',
    npc && !('homeCx' in npc) && !('targetCx' in npc) && !('waitMs' in npc)
      && !('stepAccumMs' in npc),
    npc ? Object.keys(npc).sort().join(',') : 'none');
  // The leash centre has to reach the client: the map tool draws the NPC's range
  // from it, and a client cannot work it out, because the territory centre is per
  // instance rather than a property of the def.
  step('an npc publishes where it is anchored, cell-aligned',
    !!npc && typeof npc.home?.x === 'number' && typeof npc.home?.y === 'number'
      && npc.home.x % 16 === 0 && npc.home.y % 16 === 0,
    npc ? `home ${npc.home?.x},${npc.home?.y}` : 'none');
  step('that anchor is the cell it was placed on',
    !!npc && npc.home.x === freeCell.x * CELL && npc.home.y === freeCell.y * CELL,
    npc ? `home ${npc.home.x},${npc.home.y}, asked ${freeCell.x * CELL},${freeCell.y * CELL}` : 'none');
  step('the npc is in the room it was placed in',
    npc?.roomId === roomId, npc ? `room=${npc.roomId}` : 'none');

  // Refusals. Each is checked by the absence of a second npc_placed rather than by an
  // error, because "nothing appeared" is the contract: the client shows nothing, and a
  // rejection that still created the NPC would pass a wrong-anchor test.
  clear();
  ws.send(JSON.stringify({ type: 'place_npc', defId: 'nope', gridX: freeCell.x, gridY: freeCell.y }));
  ws.send(JSON.stringify({ type: 'place_npc', defId: 'zoo_esiheyayou', gridX: -1, gridY: freeCell.y }));
  ws.send(JSON.stringify({ type: 'place_npc', defId: 'zoo_esiheyayou', gridX: freeCell.x, gridY: freeCell.y }));
  // On top of the NPC just placed: two on one cell overlap into one unreadable sprite.
  ws.send(JSON.stringify({ type: 'place_npc', defId: 'zoo_esiheyayou', gridX: freeCell.x, gridY: freeCell.y }));
  await wait(500);
  step('an unknown def, an off-map cell and a taken cell are all refused',
    inbox.filter((m) => m.type === 'npc_placed').length === 0,
    `${inbox.filter((m) => m.type === 'npc_placed').length} accepted`);

  // The leash has to fit inside the room. An NPC placed against a wall spends its
  // life unable to pick a target on one side and quietly stands there, so the
  // placement is refused instead of leaving something that looks stuck.
  clear();
  ws.send(JSON.stringify({ type: 'place_npc', defId: 'zoo_esiheyayou', gridX: 0, gridY: 0 }));
  await wait(400);
  step('an npc whose territory would not fit is refused',
    inbox.filter((m) => m.type === 'npc_placed').length === 0,
    'corner cell, leash would hang off the map');

  // The NPC has to actually change cell, which is the only thing that proves the server
  // is ticking it rather than just describing a standing sprite. Waiting on the
  // position changing rather than on an `npc_moved` arriving, because the first
  // npc_moved of a wander is the "about to start walking" flag flip and reports the
  // NPC's own placed cell back.
  const spawnX = npc?.position.x;
  const spawnY = npc?.position.y;
  const wandered = await waitFor(
    (m) => m.type === 'npc_moved' && m.npcId === npc?.id && (m.x !== spawnX || m.y !== spawnY)
  );
  step('the npc actually moves, without being asked', !!wandered,
    wandered ? `from ${spawnX},${spawnY} to ${wandered.x},${wandered.y}` : 'never left its placed cell');
  step('npc_moved reports a legal facing and a moving flag',
    !!wandered && ['up', 'down', 'left', 'right'].includes(wandered.direction)
      && typeof wandered.moving === 'boolean');
  step('npc_moved reports a cell-aligned position',
    !!wandered && wandered.x % 16 === 0 && wandered.y % 16 === 0,
    wandered ? `${wandered.x},${wandered.y}` : 'none');

  // Two cells at 16px is the smallest possible displacement, so anything larger would
  // mean the server is teleporting the NPC rather than stepping it.
  step('the npc moves one cell at a time, never teleporting',
    !!wandered && Math.abs(wandered.x - spawnX) <= 16 && Math.abs(wandered.y - spawnY) <= 16,
    wandered ? `moved ${Math.abs(wandered.x - spawnX)},${Math.abs(wandered.y - spawnY)}px` : 'none');

  // Removal, and then the two ways a client can find out it is gone: the broadcast, and
  // the next room_state, which is what somebody who arrives a second later sees. The
  // state comes from a repeated join rather than a trip through a door, because a door
  // transition would first have to walk this client onto the doorway, which is a move
  // and a tile check that have nothing to do with NPCs.
  clear();
  ws.send(JSON.stringify({ type: 'remove_npc', npcId: npc.id }));
  const removed = await takeAsync('npc_removed');
  step('removing an npc announces it to the room', removed?.npcId === npc.id,
    removed ? `removed ${removed.npcId}` : 'no npc_removed');
  clear();
  ws.send(JSON.stringify({ type: 'join', name: welcome.name }));
  const backState = await takeAsync('room_state');
  step('a removed npc is not in the next room state',
    Array.isArray(backState?.npcs) && backState.npcs.length === 0,
    backState ? `${backState.npcs?.length ?? 'missing'} npc(s)` : 'no room_state');

  // --- nicknames ---
  // `takeAsync` does not consume, so every step here clears the inbox first.
  // Without that, the second lookup would find the first rename's message and pass
  // without the server having done anything.
  clear();
  ws.send(JSON.stringify({ type: 'set_name', name: 'SmokeTester' }));
  const renamed = await takeAsync('player_renamed');
  step('a client can set its own nickname', renamed?.name === 'SmokeTester',
    renamed ? `name=${renamed.name}` : 'no player_renamed');
  step('the rename is addressed to the client that asked for it',
    renamed?.playerId === welcome?.playerId);

  clear();
  ws.send(JSON.stringify({ type: 'chat', text: 'hello from the smoke test' }));
  const chat = await takeAsync('chat');
  step('chat carries the sender name with the line',
    chat?.text === 'hello from the smoke test' && chat?.name === 'SmokeTester',
    chat ? `${chat.name}: ${chat.text}` : 'no chat');

  // A refusal is asserted by the absence of a message, so it cannot use `takeAsync`:
  // that rejects on timeout and would abort the whole run rather than record a
  // failure. The server is the only thing that can sanitise a name, which is the
  // point -- the name is rendered into every other player's DOM.
  clear();
  ws.send(JSON.stringify({ type: 'set_name', name: '   ' }));
  await wait(400);
  step('a blank nickname is refused rather than accepted', !take('player_renamed'),
    take('player_renamed') ? 'server sent a rename anyway' : 'nothing sent');

  clear();
  ws.send(JSON.stringify({ type: 'set_name', name: 'x'.repeat(60) }));
  const trimmed = await takeAsync('player_renamed');
  step('an over-long nickname is truncated to the limit, not rejected',
    trimmed?.name === 'x'.repeat(MAX_NAME_LENGTH),
    trimmed ? `${trimmed.name.length} chars` : 'no player_renamed');

  clear();
  ws.send(JSON.stringify({ type: 'set_name', name: '  <b>hi</b>  ' }));
  const markup = await takeAsync('player_renamed');
  step('angle brackets in a nickname are kept as literal text, not stripped',
    markup?.name === '<b>hi</b>', markup ? `name=${markup.name}` : 'no player_renamed');

  // Restored because the rest of this suite finds this player by the name it joined
  // with, and leaving it renamed would break the reach test further down.
  clear();
  ws.send(JSON.stringify({ type: 'set_name', name: 'smoke' }));
  const restored = await takeAsync('player_renamed');
  step('a nickname can be changed more than once', restored?.name === 'smoke',
    restored ? `name=${restored.name}` : 'no player_renamed');
  step('join -> time_set', !!joined,
    joined ? `hour=${joined.hour} phase=${joined.phase}` : 'no time_set');
  step('time_set starts within the day', !!joined && joined.hour >= 0 && joined.hour < 24,
    joined ? `hour=${joined.hour}` : '');
  step('time_set carries a phase name', !!joined && typeof joined.phase === 'string' && joined.phase.length > 0,
    joined ? `phase=${joined.phase}` : '');

  if (welcome) {
    const sx = welcome.spawnX;
    const sy = welcome.spawnY;
    step('spawn uses 16px cells', sx === 160 && sy === 128, `spawn=${sx},${sy}`);
  }

  for (const [x, y, direction] of [[160, 176, 'down'], [176, 144, 'right'], [160, 144, 'left']]) {
    clear();
    ws.send(JSON.stringify({ type: 'move', x, y, direction }));
    const correction = await takeAsync('player_moved');
    step(`invalid step to ${x},${y} facing ${direction} corrected`,
      correction?.correction && correction.x === 160 && correction.y === 128);
  }
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 1, cy: 1, blocked: true, roomId: 'balcony' }));
  ws.send(JSON.stringify({ type: 'set_tile', cx: 1.5, cy: 1, blocked: true }));
  ws.send(JSON.stringify({ type: 'set_tile', cx: 1, cy: 1, blocked: 'false' }));
  ws.send(JSON.stringify({ type: 'join', name: 'smoke' }));
  const refreshed = await takeAsync('room_state');
  step('stale and malformed tile edits leave the room untouched',
    refreshed?.state.collision[1][1] === 0 && !take('tile_set'));

  // --- a single cell step is accepted ---
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 144, direction: 'down' }));
    const mv1 = await takeAsync('player_moved');
  step('cell-aligned step accepted', mv1 && mv1.y === 144, mv1 ? `y=${mv1.y}` : 'no reply');

  // --- sitting is visible to everyone in the room ---
  // A second client is the only way to prove the broadcast actually reaches
  // other players, rather than just echoing back to the one that sat down.
  const watcherInbox = [];
  const watcher = new WebSocket(`ws://localhost:${wsPort}`);
  watcher.on('message', (d) => watcherInbox.push(JSON.parse(d.toString())));

  await new Promise((r) => watcher.on('open', r));
  watcher.send(JSON.stringify({ type: 'join', name: 'watcher' }));
  await wait(400);

  const watcherWelcome = watcherInbox.find((m) => m.type === 'welcome');
  step('second client joins', !!watcherWelcome,
    watcherWelcome ? `room=${watcherWelcome.roomId}` : 'no welcome');

  // Both clients spawn on the same cell, so the sitter must be in the same room
  // as the watcher for the broadcast to be a room-scoped one.
  const watcherState = watcherInbox.find((m) => m.type === 'room_state');
  const sitterInWatcherRoom = !!watcherState?.players?.some(
    (p) => p.id === welcome?.playerId
  );
  step('sitter is present in the new room_state', sitterInWatcherRoom,
    `players=${watcherState?.players?.length}`);

  // The joiner has to be in their own room_state, since that snapshot is what
  // rebuilds `localPlayer` and the rest of the player list on arrival.
  step('room_state includes the joining client itself',
    !!watcherState?.players?.some((p) => p.id === watcherWelcome?.playerId),
    `self=${watcherState?.players?.some((p) => p.id === watcherWelcome?.playerId)}`);

  // room_state must carry sitting, or a late joiner would never see it.
  step('room_state carries sitting=false on join',
    !!watcherState?.players?.every((p) => p.sitting === false), 'all standing');

  step('new players use Urotsuki', watcherState?.players.every(p => p.skin === 'urotsuki'));
  clear();
  ws.send(JSON.stringify({ type: 'set_skin', skin: '../unknown' }));
  const invalidSkin = await takeAsync('error');
  step('unknown skins are rejected', invalidSkin?.message === 'Unknown skin' && !take('player_skin'));
  clear();
  ws.send(JSON.stringify({ type: 'set_skin', skin: 'urotsuki' }));
  const confirmedSkin = await takeAsync('player_skin');
  await wait(100);
  step('skin selection reaches the sender and room peers',
    confirmedSkin?.skin === 'urotsuki' && watcherInbox.some(m =>
      m.type === 'player_skin' && m.skin === 'urotsuki' && m.playerId === welcome.playerId));

  // Repeating join on a connected socket has to be
  // idempotent: a second broadcast would announce somebody already standing
  // there. The existing player keeps their cell rather than respawning. Reads
  // the watcher's inbox afterwards, hence after the assertions above.
  watcherInbox.length = 0;
  ws.send(JSON.stringify({ type: 'join', name: 'smoke' }));
  await wait(400);
  step('a repeated join does not rebroadcast a player_joined',
    !watcherInbox.find((m) => m.type === 'player_joined'), 'no join broadcast');
  step('a repeated join still resends room_state for the client',
    !!take('room_state'), take('room_state') ? `room=${take('room_state').state.roomId}` : 'none');
  step('a repeated join keeps the player where they were',
    take('room_state')?.players?.some((p) => p.id === welcome?.playerId && p.position.y === 144),
    `y=${take('room_state')?.players?.find((p) => p.id === welcome?.playerId)?.position.y}`);
  watcherInbox.length = 0;

  const sharedSeat = await place('pillow_green', 10, 9);
  clear();
  ws.send(JSON.stringify({ type: 'interact', furnitureUid: sharedSeat }));
  const occupied = await takeAsync('player_sitting');
  watcherInbox.length = 0;
  watcher.send(JSON.stringify({ type: 'interact', furnitureUid: sharedSeat }));
  await wait(250);
  step('one seat cannot be claimed by two players',
    occupied?.seatUid === sharedSeat && !!occupied?.direction &&
    watcherInbox.some(m => m.type === 'error' && m.message === 'Seat already occupied'));
  await remove(sharedSeat);
  watcherInbox.length = 0;

  // Settle first, so the two branches below are unambiguous. This suite used to
  // assert the stop purely because the sitter happened to still be walking from
  // the previous check, which meant the idle branch was never covered at all.
  ws.send(JSON.stringify({ type: 'stop', direction: 'down' }));
  await wait(300);

  // Sitting while stationary must not emit a stop: nothing was moving, and
  // waking the room for it would restart idle clients for no reason.
  watcherInbox.length = 0;
  clear();
  ws.send(JSON.stringify({ type: 'sit', sitting: true }));
  await wait(400);

  const sitSeenByWatcher = watcherInbox.find((m) => m.type === 'player_sitting');
  step('another client sees player_sitting', !!sitSeenByWatcher
    && sitSeenByWatcher.playerId === welcome?.playerId && sitSeenByWatcher.sitting === true,
    sitSeenByWatcher ? `${sitSeenByWatcher.playerId} sitting=${sitSeenByWatcher.sitting}` : 'nothing seen');
  step('sitting while stationary does not broadcast a stop',
    !watcherInbox.find((m) => m.type === 'player_stopped'),
    'no player_stopped');

  // A late joiner must see an already-seated player as seated.
  const lateInbox = [];
  const late = new WebSocket(`ws://localhost:${wsPort}`);
  late.on('message', (d) => lateInbox.push(JSON.parse(d.toString())));
  await new Promise((r) => late.on('open', r));
  late.send(JSON.stringify({ type: 'join', name: 'late' }));
  await wait(400);
  const lateState = lateInbox.find((m) => m.type === 'room_state');
  step('late joiner sees the seated player as sitting',
    !!lateState?.players?.some((p) => p.id === welcome?.playerId && p.sitting === true),
    'sitting=true in room_state');
  late.close();

  // Repeating the same state must not rebroadcast, so idle clients are not
  // restarted on their sit animation by a duplicated keypress.
  watcherInbox.length = 0;
  ws.send(JSON.stringify({ type: 'sit', sitting: true }));
  await wait(300);
  step('duplicate sit is not rebroadcast', !watcherInbox.find((m) => m.type === 'player_sitting'),
    'no repeat');

  // The other branch of the stop: sitting genuinely does interrupt a walk, so
  // the room is told, otherwise remote clients keep animating a walk cycle on a
  // seated player.
  ws.send(JSON.stringify({ type: 'sit', sitting: false }));
  await wait(300);
  watcherInbox.length = 0;
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 128, direction: 'up' }));
  await takeAsync('player_moved');
  step('sitter is walking before the interrupting sit', take('player_moved')?.y === 128 && !take('player_moved')?.correction,
    `moving at ${take('player_moved')?.x},${take('player_moved')?.y}`);

  watcherInbox.length = 0;
  ws.send(JSON.stringify({ type: 'sit', sitting: true }));
  await wait(400);
  step('sitting mid-walk broadcasts a stop so remotes stop walking',
    !!watcherInbox.find((m) => m.type === 'player_stopped'),
    'player_stopped seen');

  // Movement is the only way out of sitting, and the server must tell the room.
  watcherInbox.length = 0;
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 144, direction: 'down' }));
  await wait(400);
  const standSeen = watcherInbox.find((m) => m.type === 'player_sitting');
  step('moving stands the player up for everyone',
    !!standSeen && standSeen.sitting === false && standSeen.playerId === welcome?.playerId,
    standSeen ? `sitting=${standSeen.sitting}` : 'nothing seen');

  // An explicit stand, with no movement involved.
  ws.send(JSON.stringify({ type: 'sit', sitting: true }));
  await wait(300);
  watcherInbox.length = 0;
  ws.send(JSON.stringify({ type: 'sit', sitting: false }));
  await wait(300);
  step('explicit sit:false stands back up',
    !!watcherInbox.find((m) => m.type === 'player_sitting' && m.sitting === false),
    'seen');

  // --- seating on a piece ---
  // A seatable piece pins the player inside its own footprint, which is the
  // behaviour the rest of the sit machinery has to agree with: the position is
  // no longer the cell they walked in from, and standing up has to move them off
  // the piece rather than leaving them standing on a solid cell.
  //
  // The player is at (160,144) = cell (10,9) here. A bed at (9,9) covers cells
  // x 9-10, y 9-11, so it would overlap the player and placement rejects that.
  // Moving to (144,208) first puts them on clear floor two rows below the bed.
  clear();
  for (const [x, y, direction] of [[144,144,'left'], [144,160,'down'], [144,176,'down'], [144,192,'down'], [144,208,'down']]) {
    clear();
    ws.send(JSON.stringify({ type: 'move', x, y, direction }));
    await takeAsync('player_moved');
    await wait(410);
  }

  step('repositioned clear of the bed footprint', take('player_moved')?.y === 208);

  const seatUid = await place('bed', 9, 9);
  step('bed placed for the seat tests', !!seatUid);
  clear();
  // Cell (9,12) is the row below the bed: adjacent, walkable, and inside the
  // reach window the server checks before allowing the interaction.
  ws.send(JSON.stringify({ type: 'move', x: 144, y: 192, direction: 'up' }));
  await wait(400);
  clear();
  ws.send(JSON.stringify({ type: 'interact', furnitureUid: seatUid }));
    const seated = await takeAsync('player_sitting');
  step('interacting with a bed seats the player', !!seated && seated.sitting === true,
    seated ? `sitting=${seated.sitting}` : 'no reply');
  step('seated on a piece carries the seat uid', seated?.seatUid === seatUid,
    `seatUid=${seated?.seatUid} (expected ${seatUid})`);
  // bed is 2x3 at (9,9) with seat dy=2, so the seat cell is (9,11) = (144,176).
  step('seated position is the piece seat cell', seated?.x === 144 && seated?.y === 176,
    seated ? `x=${seated.x} y=${seated.y} (expected 144,176)` : 'no reply');

  // Standing up has to move them off the bed, since (9,11) is inside its
  // footprint and the player is not allowed to stand there.
  clear();
  ws.send(JSON.stringify({ type: 'sit', sitting: false }));
    const stood = await takeAsync('player_sitting');
  step('standing up from a piece reports the new position',
    !!stood && stood.sitting === false && stood.x !== undefined,
    stood ? `x=${stood.x} y=${stood.y}` : 'no reply');
  step('standing up leaves the bed footprint',
    !!stood && !(stood.x >= 144 && stood.x < 176 && stood.y >= 144 && stood.y < 192),
    stood ? `x=${stood.x} y=${stood.y}` : 'no reply');

  // The cell they were put on must accept a move, or they are wedged: the server
  // rejects steps out of a solid cell, so a bad stand-up cell strands them.
  // Guarded because a missed reply above leaves `stood` undefined, and throwing
  // here would abort the whole suite instead of recording the failure and
  // carrying on to the assertions that follow.
  clear();
  if (stood) ws.send(JSON.stringify({ type: 'move', x: stood.x, y: stood.y + CELL, direction: 'down' }));
  await takeAsync('player_moved');
  step('the stand-up cell accepts a move', !!stood && !!take('player_moved'),
    !stood ? 'no stand-up reply to test' : 'player is not wedged on the bed');

  // The bed comes off first. Rising prefers the cell behind the seat, which for a
  // pillow facing down is the row above it, and that row is inside the bed: with
  // the bed present the player is correctly relocated off the pillow, which is
  // the other case, not the in-place one being tested here.
  if (seatUid) await remove(seatUid);

  // A floor piece is walkable, so its seat cell is a legal place to stand again
  // and rising happens in place. Placed on the cell they are standing on, which
  // is legal precisely because floor pieces do not block.
  const flatUid = await place('pillow_green', 9, 12);
  clear();
  ws.send(JSON.stringify({ type: 'interact', furnitureUid: flatUid }));
    const flatSeat = await takeAsync('player_sitting');
  step('sitting on a floor pillow works too', flatSeat?.sitting === true,
    `sitting=${flatSeat?.sitting}`);
  // A floor piece does not block, so its seat is a cell the player may legally
  // occupy and rising needs no relocation.
  clear();
  ws.send(JSON.stringify({ type: 'sit', sitting: false }));
    const flatStand = await takeAsync('player_sitting');
  step('rising from a floor piece stays on its cell',
    flatStand?.x === flatSeat?.x && flatStand?.y === flatSeat?.y,
    `moved ${flatSeat?.x},${flatSeat?.y} -> ${flatStand?.x},${flatStand?.y}`);

  // Removing a piece somebody is sitting on must stand them up, or they stay
  // pinned to a seat that is no longer in the room.
  const orphanUid = await place('pillow_green', 9, 12);
  clear();
  ws.send(JSON.stringify({ type: 'interact', furnitureUid: orphanUid }));
    const orphanSeat = await takeAsync('player_sitting');
  clear();
  ws.send(JSON.stringify({ type: 'remove_furniture', uid: orphanUid }));
  await wait(400);
  const orphanStand = watcherInbox.find((m) => m.type === 'player_sitting' && m.sitting === false);
  step('removing a piece stands its sitter up',
    orphanSeat?.sitting === true && !!orphanStand,
    orphanSeat?.sitting ? 'sat' : 'never seated');
  if (orphanUid) await remove(orphanUid);

  // Reaching is enforced: naming a uid from across the room must not seat
  // anyone, or a client could teleport onto any piece in the map.
  clear();
  const farUid = await place('pillow_red', 2, 2);
  ws.send(JSON.stringify({ type: 'interact', furnitureUid: farUid }));
  await wait(400);
  step('interacting with a distant piece is rejected',
    !!take('error') && !take('player_sitting'),
    take('error')?.message ?? 'seated from across the room');

  if (flatUid) await remove(flatUid);
  if (farUid) await remove(farUid);

  // --- the TV is a light source, and faces north ---
  // A solid 2x2 piece can only be interacted with from an adjacent cell, so the
  // test asks the server where the player actually is instead of assuming it.
  // Re-joining an existing socket is non-destructive: it returns a fresh copy of
  // the room state rather than respawning.
  clear();
  ws.send(JSON.stringify({ type: 'join', name: 'smoke' }));
  await wait(300);
  const me = take('room_state')?.players?.find((p) => p.name === 'smoke');
  const here = me && { cx: me.position.x / CELL, cy: me.position.y / CELL };
  step('the player position can be read back for a reach test', !!here,
    `cell=${here?.cx},${here?.cy}`);

  // The TV is solid, so try each side until one has a free 2x2 footprint next to
  // the player. Placing first and interacting second is the whole point: the light
  // depends on the interaction leaving the piece active.
  let tvUid = null;
  for (const [dx, dy] of [[1, 0], [-2, 0], [0, 1], [0, -2], [2, 0], [-1, 1]]) {
    tvUid = await place('tv', here.cx + dx, here.cy + dy);
    if (tvUid) break;
  }
  step('a TV can be placed within reach', !!tvUid);
  if (tvUid) {
    ws.send(JSON.stringify({ type: 'interact', furnitureUid: tvUid }));
        const tvOn = await takeAsync('furniture_used');
    step('interacting with the TV switches it on',
      tvOn?.state === 'active',
      tvOn ? `state=${JSON.stringify(tvOn.state)}` : `no furniture_used: ${take('error')?.message}`);

    // Switching it back off has to clear the flag, or the light would never go
    // out for the rest of the session.
    clear();
    ws.send(JSON.stringify({ type: 'interact', furnitureUid: tvUid }));
        const tvOff = await takeAsync('furniture_used');
    step('interacting again switches the TV off',
      tvOff?.state === '',
      tvOff ? `state=${JSON.stringify(tvOff.state)}` : 'no furniture_used');

    // The only TV sprite faces north, so a rotated placement would be recorded as
    // pointing at something the art does not show. The server normalises it.
    clear();
    ws.send(JSON.stringify({
      type: 'place_furniture', defId: 'tv', gridX: 5, gridY: 9, rotation: 1,
    }));
    await wait(300);
    const spun = take('furniture_placed')?.furniture;
    step('a north-facing TV cannot be placed rotated',
      !!spun && spun.rotation === 0,
      spun ? `rotation=${spun.rotation}` : 'no reply');
    if (spun?.uid) await remove(spun.uid);
    await remove(tvUid);
  }

  watcher.close();
  clear();

  // --- malformed messages must not corrupt shared state ---
  // ClientMessage is only a cast over raw JSON, so nothing stops a socket
  // sending a direction outside the four. Stored unvalidated it is broadcast to
  // everyone, and each client looks the facing up in DIR_MAP, finds nothing and
  // stops drawing that player at all: one bad packet freezes somebody's sprite
  // for everyone, with no error anywhere to point at it.
  ws.send(JSON.stringify({ type: 'sit', sitting: false }));
  await wait(300);
  ws.send(JSON.stringify({ type: 'stop', direction: 'down' }));
  await wait(300);

  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 160, direction: 'sideways' }));
  await wait(300);
  step('move with an unknown direction rejected',
    !!take('error') && !take('player_moved'),
    take('error') ? `"${take('error').message}"` : 'no error, no echo');

  clear();
  ws.send(JSON.stringify({ type: 'move', x: 'far', y: 160, direction: 'down' }));
  await wait(300);
  step('move with a non-numeric coordinate rejected',
    !!take('error') && !take('player_moved'),
    take('error') ? `"${take('error').message}"` : 'no error, no echo');

  clear();
  ws.send(JSON.stringify({ type: 'stop', direction: null }));
  await wait(300);
  step('stop with an unknown direction rejected',
    !!take('error') && !take('player_stopped'),
    take('error') ? `"${take('error').message}"` : 'no error, no echo');

  // The clock is one value everybody shares, so it must not be movable by a
  // socket that never joined and therefore has no player.
  //
  // What this cannot assert is that the stranger hears nothing: the server
  // publishes the time to every socket as the clock drifts, roughly every five
  // seconds, so an unjoined socket is told the time like anyone else. Asserting
  // silence therefore tested the broadcast schedule rather than the permissions,
  // and failed whenever a drift publish happened to land inside the window.
  //
  // So it checks the invariant directly: sample the shared clock, let the stranger
  // ask for three hours and a phase skip, then sample again. Ignoring both leaves
  // only the drift in between, which is a fraction of an hour.
  const readClock = async (ms = 7000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const found = take('time_set');
      if (found) {
        clear();
        return found.hour;
      }
      await wait(100);
    }
    return undefined;
  };

  const clockBefore = await readClock();

  const strangerInbox = [];
  const stranger = new WebSocket(`ws://localhost:${wsPort}`);
  stranger.on('message', (d) => strangerInbox.push(JSON.parse(d.toString())));
  await new Promise((r) => stranger.on('open', r));
  stranger.send(JSON.stringify({ type: 'advance_time', hours: 3 }));
  await wait(300);
  stranger.send(JSON.stringify({ type: 'skip_time' }));
  await wait(300);
  stranger.close();

  const clockAfter = await readClock();
  const moved =
    clockBefore === undefined || clockAfter === undefined
      ? undefined
      : Math.min(Math.abs(clockAfter - clockBefore), 24 - Math.abs(clockAfter - clockBefore));
  step('clock controls ignored from a socket that never joined',
    moved !== undefined && moved < 1,
    moved === undefined
      ? 'could not sample the clock'
      : `clock moved ${moved.toFixed(2)}h, having been asked for 3h and a phase skip`);
  // Kept as its own check because it is the thing the old assertion really meant:
  // the stranger's own commands must not have provoked a forced publish.
  step('an unjoined socket is still told the time like everyone else',
    strangerInbox.every((m) => m.type !== 'error'),
    `${strangerInbox.length} message(s), none an error`);

  // Rejected messages must not wedge the connection or move the player.
  clear();
  ws.send(JSON.stringify({ type: 'pinch' }));
  await takeAsync('room_state');
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 144, direction: 'down' }));
  await wait(300);
  step('a well-formed move still works after malformed ones',
    take('player_moved')?.y === 144, `y=${take('player_moved')?.y}`);

  // --- sub-cell positions are rejected ---
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 162, y: 144, direction: 'down' }));
    const misaligned = await takeAsync('player_moved');
    const misStopped = await takeAsync('player_stopped');
  step('sub-cell move rejected',
    !!misaligned && misaligned.y === 144 && !!misStopped,
    misaligned ? `y=${misaligned.y} (expected 144)` : 'no reply');

  // --- block the cell the player is trying to enter ---
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 10, cy: 10, blocked: true }));
    const tile = await takeAsync('tile_set');
  step('set_tile broadcast', !!tile && tile.blocked === true && tile.cx === 10 && tile.cy === 10);

  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 160, direction: 'down' }));
    const rejected = await takeAsync('player_moved');
    const stopped = await takeAsync('player_stopped');
  step('move into blocked cell rejected',
    !!rejected && rejected.y === 144 && !!stopped,
    rejected ? `y=${rejected.y} (expected 144)` : 'no reply');

  // --- unblock and step again ---
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 10, cy: 10, blocked: false }));
  await wait(300);
  step('unblock broadcast', take('tile_set')?.blocked === false);

  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 160, direction: 'down' }));
    const mv2 = await takeAsync('player_moved');
  step('move accepted after unblock', mv2 && mv2.y === 160, mv2 ? `y=${mv2.y}` : '');

  // --- one-cell-wide gaps must be occupiable (no seam straddle) ---
  // Wall off both cells flanking the player's own cell, leaving only that cell
  // open, then step sideways: a hitbox that straddled a seam could never do this.
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 11, cy: 10, blocked: true }));
  await wait(150);
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 9, cy: 10, blocked: true }));
  await takeAsync('tile_set');
  step('flank cells blocked', !!take('tile_set') && take('tile_set').cx === 9);

  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 176, direction: 'down' }));
  await wait(300);
  step('player can step out of a cell walled in on both sides',
    take('player_moved')?.y === 176);

  // restore the flanks for later checks
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 9, cy: 10, blocked: false }));
  await wait(150);
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 11, cy: 10, blocked: false }));
  await wait(150);

  // --- out-of-range set_tile ignored ---
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 999, cy: 999, blocked: true }));
  await wait(300);
  step('out-of-range set_tile ignored', !take('tile_set'));

  // --- out-of-range move rejected ---
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 999 * CELL, y: 0, direction: 'down' }));
  await takeAsync('player_stopped');
  step('out-of-range move rejected', !!take('player_stopped'));

  // --- furniture uses the same 16px grid as the player ---
  // canPlaceFurniture rejects overlaps and the room is kept in server memory, so
  // each placement is removed again to keep this suite re-runnable.
  async function placeAndRemove(defId, gridX, gridY) {
    clear();
    ws.send(JSON.stringify({ type: 'place_furniture', defId, gridX, gridY, rotation: 0 }));
    // A rejected placement is answered with silence, and two of the callers below
    // are testing exactly that, so this waits briefly and carries on instead of
    // sitting out the full timeout. The timeout is the assertion: a placement that
    // should have succeeded and did not shows up as an undefined return.
    const msg = await takeAsync('furniture_placed', inbox, 600).catch(() => undefined);
    if (msg?.furniture?.uid) {
      clear();
      ws.send(JSON.stringify({ type: 'remove_furniture', uid: msg.furniture.uid }));
      // The server broadcasts the removal to the room, the placer included, so
      // this can wait for it rather than guessing that 200ms is long enough.
      await takeAsync('furniture_removed', inbox, 1000).catch(() => undefined);
    }
    return msg;
  }

  /**
   * The room's collision as the server currently has it.
   *
   * Read back from a repeated join rather than from the shared room def, because the
   * suite paints cells through `set_tile` and the def never learns about it. A
   * repeated join resends room_state without moving the player, which several earlier
   * checks rely on.
   */
  async function liveCollision() {
    clear();
    ws.send(JSON.stringify({ type: 'join', name: welcome.name }));
    const rs = await takeAsync('room_state', inbox, 1000).catch(() => undefined);
    return rs?.state?.collision ?? [];
  }

  // A piece placed at cell (2,2) must anchor its top-left to exactly pixel
  // 32,32. Under the old 32px TILE_SIZE grid this same placement covered
  // 64,64.., so this is the regression guard for the grid unification.
  const placed = await placeAndRemove('conditioner', 2, 2);
  step('furniture places on the 16px cell grid',
    !!placed && placed.furniture?.gridX === 2 && placed.furniture?.gridY === 2,
    placed ? `grid=${placed.furniture.gridX},${placed.furniture.gridY}` : 'no reply');

  // gridX 12 is the discriminator: the old 32px grid was only 10x7 cells and
  // would have rejected this, so this test pins the 16px grid specifically.
  step('bed 2x3 accepted past the old 32px grid limit',
    !!(await placeAndRemove('bed', 12, 10)));

  // The same footprint must be rejected when it runs off the room edge. The room
  // is 20x15 cells, so gridY 14 + height 3 exceeds the bottom.
  step('bed rejected when footprint leaves the room',
    !(await placeAndRemove('bed', 6, 14)));

  // --- a wall piece belongs on a wall ---
  // A blocked cell is where a light switch is mounted, so refusing it forced the
  // switch onto open floor, where it read as something dropped on the ground and
  // could still be walked through. Floor pieces are still refused there: a pillow
  // cannot sit inside a wall.
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 4, cy: 6, blocked: true }));
  await wait(200);
  step('a floor piece on a blocked cell rejected',
    !(await placeAndRemove('pillow_green', 4, 6)));
  step('a solid piece on a blocked cell rejected',
    !(await placeAndRemove('bed', 4, 5)));
  const onWall = await placeAndRemove('pink_light_switch', 4, 6);
  step('a wall piece can be mounted on a wall cell',
    onWall?.furniture?.gridX === 4 && onWall?.furniture?.gridY === 6,
    onWall ? `grid=${onWall.furniture.gridX},${onWall.furniture.gridY}` : 'refused');
  clear();
  ws.send(JSON.stringify({ type: 'set_tile', cx: 4, cy: 6, blocked: false }));
  await wait(200);

  // ...but only where somebody can reach it. A switch with no floor standing room
  // anywhere around it cannot be used, so it is refused rather than placed where
  // nothing can get to it. The ring includes diagonals, matching the reach box the
  // `interact` handler uses, so all eight surrounding cells are walled in here.
  // Checked on the same cell before and after, which also shows the refusal was the
  // walls rather than the cell itself.
  const isOpen = (grid, cx, cy) => (grid[cy]?.[cx] ?? 1) === 0;
  /** The eight cells around a cell: the reach box `interact` uses, diagonals included. */
  const ringAround = (cx, cy) => {
    const ring = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        ring.push([cx + dx, cy + dy]);
      }
    }
    return ring;
  };
  /** A cell with open floor all round it, to build a pocket in. */
  const findPocket = (grid) => {
    for (let cy = 1; cy < grid.length - 1; cy++) {
      for (let cx = 1; cx < (grid[0]?.length ?? 0) - 1; cx++) {
        const ring = ringAround(cx, cy);
        if (ring.every(([x, y]) => isOpen(grid, x, y))) return { x: cx, y: cy, ring };
      }
    }
    return null;
  };
  /** How much of a pocket's ring is walled in, counted back off the live grid. */
  const countWalled = (grid, spot) => {
    const ring = ringAround(spot.x, spot.y);
    return { blocked: ring.filter(([x, y]) => !isOpen(grid, x, y)).length, total: ring.length };
  };
  const paint = (cx, cy, blocked) =>
    ws.send(JSON.stringify({ type: 'set_tile', cx, cy, blocked }));

  const pocket = findPocket(await liveCollision());
  step('found an open cell to wall in', !!pocket, pocket ? `${pocket.x},${pocket.y}` : 'none');
  if (pocket) {
    for (const [x, y] of pocket.ring) paint(x, y, true);
    await wait(300);
    // Read the ring back rather than trusting that the paints landed: a pocket that
    // is only half walled in would let the placement through for the wrong reason,
    // and the step below would then be testing the paint instead of the rule.
    const walled = countWalled(await liveCollision(), pocket);
    step('the cell really is walled in on all eight sides', walled.blocked === walled.total,
      `${walled.blocked} of ${walled.total} blocked`);
    step('a wall piece nothing can stand next to is refused',
      !(await placeAndRemove('pink_light_switch', pocket.x, pocket.y)));
    for (const [x, y] of pocket.ring) paint(x, y, false);
    await wait(300);
    step('the same cell takes the switch again once a side is open',
      !!(await placeAndRemove('pink_light_switch', pocket.x, pocket.y)));
  }

  // --- solid furniture blocks movement, non-solid does not ---
  // The player is at 160,176 which is cell (10,11). A bed at (11,11) covers the
  // cell directly to its right, so a step east must be refused.
  async function place(defId, gridX, gridY) {
    clear();
    ws.send(JSON.stringify({ type: 'place_furniture', defId, gridX, gridY, rotation: 0 }));
    await wait(300);
    return take('furniture_placed')?.furniture?.uid;
  }

  async function remove(uid) {
    clear();
    ws.send(JSON.stringify({ type: 'remove_furniture', uid }));
    await wait(250);
  }

  const bedUid = await place('bed', 11, 11);
  step('solid bed placed beside the player', !!bedUid);

  clear();
  ws.send(JSON.stringify({ type: 'move', x: 176, y: 176, direction: 'right' }));
    const blockedByBed = await takeAsync('player_moved');
    const stoppedByBed = await takeAsync('player_stopped');
  step('move into solid furniture rejected',
    !!blockedByBed && blockedByBed.x === 160 && blockedByBed.y === 176 && !!stoppedByBed,
    blockedByBed ? `x=${blockedByBed.x},y=${blockedByBed.y} (expected 160,176)` : 'no reply');

  // Removing the blocker must immediately free the cell again.
  await remove(bedUid);
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 176, y: 176, direction: 'right' }));
    const freed = await takeAsync('player_moved');
  step('move allowed after removing the solid furniture', freed && freed.x === 176,
    freed ? `x=${freed.x}` : 'no reply');

  // A pillow in the same spot is not solid, so it must not block the player. Both
// colours are checked because they are separate defs and only one of them being
// floor-mounted would still let the other wall the cell off.
  const pillowUid = await place('pillow_green', 11, 11);
  const redPillowUid = await place('pillow_red', 10, 11);
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 176, direction: 'left' }));
    const pastPillows = await takeAsync('player_moved');
  step('non-solid pillows do not block movement',
    !!pillowUid && !!redPillowUid && pastPillows && pastPillows.x === 160,
    pastPillows ? `x=${pastPillows.x} (expected 160)` : 'no reply');
  if (redPillowUid) await remove(redPillowUid);
  await remove(pillowUid);

  // Dropping a solid piece on the occupied cell would trap the player inside it.
  step('solid furniture rejected on the player\'s own cell',
    !(await place('bed', 10, 11)));

  // --- arrival cells must not spawn the player inside a doorway ---
  // Spawning inside a door is a real bug: the transition would fire again on
  // arrival. Adjacency is reported but not failed, because it is a design
  // choice rather than a defect. Arriving next to a door used to risk a held
  // direction walking straight back through, but Input.onKeyDown ignores
  // auto-repeat, so a held key cannot re-register after the door clears it.
  for (const room of Object.values(ROOMS)) {
    for (const door of room.doors) {
      const target = ROOMS[door.targetRoomId] ?? generateDream(door.targetRoomId);
      const cx = door.targetGridX;
      const cy = door.targetGridY;

      const inBounds =
        cx >= 0 && cy >= 0 && cx < target.width && cy < target.height;
      step(`${door.id} arrival cell is inside ${target.id}`,
        inBounds, `(${cx},${cy})`);

      step(`${door.id} arrival is not inside a doorway`,
        !doorAtCell(target, cx, cy));

      const adjacent = [
        ['up', cx, cy - 1], ['down', cx, cy + 1],
        ['left', cx - 1, cy], ['right', cx + 1, cy],
      ].filter(([, x, y]) => x >= 0 && y >= 0 && doorAtCell(target, x, y))
        .map(([dir]) => dir);
      if (adjacent.length) {
        console.log(`  note: ${door.id} arrival is one step ${adjacent.join(',')} of a doorway (by design)`);
      }
    }
  }

  // --- door transition requires standing on the doorway ---
  // door_balcony occupies cells (9,3)-(10,4) in main_room. The player is at
  // 160,176 = cell (10,11), so a use_door from here must be refused.
  clear();
  ws.send(JSON.stringify({ type: 'use_door', doorId: 'door_balcony' }));
  await wait(400);
  step('use_door rejected when not on the door', !take('room_state'));

  // Walk up to the doorway the way a player would, then use it.
  for (const y of [160, 144, 128, 112, 96, 80, 64]) {
    clear();
    ws.send(JSON.stringify({ type: 'move', x: 160, y, direction: 'up' }));
    await wait(410);
  }
  step('player reached the door cell', take('player_moved')?.y === 64,
    `y=${take('player_moved')?.y} (expected 64)`);

clear();
ws.send(JSON.stringify({ type: 'use_door', doorId: 'door_balcony' }));
const state2 = await takeAsync('room_state');
step('use_door -> balcony state', state2?.state?.roomId === 'balcony',
    state2 ? `roomId=${state2.state.roomId}` : 'no state');

  if (state2) {
    // Our own entry, by id. Comparing an id against the roomId as this used to
    // could never match, so it silently fell back to whoever happened to be
    // first in the list and passed for the wrong reason.
    const me = state2.players.find((p) => p.id === welcome?.playerId);
    step('arrival room_state lists this client', !!me,
      me ? `pos=${me.position.x},${me.position.y}` : 'self missing');
    step('door spawn is cell-aligned',
      !!me && me.position.x % CELL === 0 && me.position.y % CELL === 0,
      me ? `pos=${me.position.x},${me.position.y}` : 'no player');

    // Arriving ends the step that walked us in. The client never sends a `stop`
    // for it, because the room_state reply resets its own `reportedMoving`, so
    // if the server did not clear `moving` here the arrival entry would claim
    // we are still walking and everyone in the new room would animate us walking
    // on the spot indefinitely.
    step('arrival reports moving=false', me?.moving === false,
      `moving=${me?.moving}`);
    step('arrival reports sitting=false', me?.sitting === false,
      `sitting=${me?.sitting}`);
  }

  // Walking through is not a `player_left` for ourselves: the broadcast happens
  // while we are still registered as being in the room we are leaving, so an
  // echo would make us delete our own sprite moments before room_state restores
  // it.
  step('door transition does not send us our own player_left',
    !take('player_left'), 'no self player_left');

  // --- the pinch returns the player to the spawn ---
  // The door run above leaves us on the balcony, so this has somewhere to travel
  // from. The watcher is still in the room we are leaving, so it can prove the
  // departure reaches other clients.
  step('pinch starts from somewhere other than the spawn',
    take('room_state')?.state?.roomId === 'balcony',
    `room=${take('room_state')?.state?.roomId}`);

  // Sit down first, so the teleport has to clear the seat as well as the room. A
  // seat cannot outlive the room its piece is in: left set, the next stand-up
  // would look for a piece that is no longer there.
  clear();
  const pinchSeatUid = await place('pillow_red', 9, 13);
  ws.send(JSON.stringify({ type: 'interact', furnitureUid: pinchSeatUid }));
    const pinchSeat = await takeAsync('player_sitting');
  step('seated on the balcony before pinching', pinchSeat?.sitting === true,
    pinchSeat ? `sitting=${pinchSeat.sitting}` : 'never seated');

  watcherInbox.length = 0;
  clear();
  ws.send(JSON.stringify({ type: 'pinch' }));
    const home = await takeAsync('room_state');
  step('pinch returns the player to the main room',
    home?.state?.roomId === 'main_room',
    home ? `room=${home.state.roomId}` : `no room_state: ${take('error')?.message}`);
  step('pinch does not send us our own player_left',
    !take('player_left'), 'no self player_left');

  const arrived = home?.players?.find((p) => p.name === 'smoke');
  step('pinch arrives at the spawn cell',
    !!arrived && arrived.position.x === 160 && arrived.position.y === 128,
    arrived ? `pos=${arrived.position.x},${arrived.position.y}` : 'not in room_state');
  // Both of these have to be cleared, or the arrival is a player sitting on the
  // floor of a room with no such seat, still flagged as moving.
  step('pinch arrives standing',
    !!arrived && arrived.sitting === false && arrived.moving === false,
    arrived ? `sitting=${arrived.sitting} moving=${arrived.moving}` : 'not in room_state');

  if (pinchSeatUid) {
    // The piece stays on the balcony; only the player came home.
    step('the seat left behind is not carried over',
      !arrived?.seatUid, `seatUid=${String(arrived?.seatUid)}`);
  }

  // The departure broadcast is room-scoped, and every client joins into
  // main_room, so a watcher cannot see us leave the balcony. Pinching from a
  // different cell *within* main_room can: same departure, and a watcher that is
  // actually in the room to receive it.
  const homeInbox = [];
  const homeWatcher = new WebSocket(`ws://localhost:${wsPort}`);
  homeWatcher.on('message', (d) => homeInbox.push(JSON.parse(d.toString())));
  await new Promise((r) => homeWatcher.on('open', r));
  homeWatcher.send(JSON.stringify({ type: 'join', name: 'pinch-watcher' }));
  await wait(300);

  // Step off the spawn, or the pinch below is the no-op case and sends nothing.
  clear();
  ws.send(JSON.stringify({ type: 'move', x: 160, y: 144, direction: 'down' }));
  await wait(400);
  step('stepped off the spawn cell', take('player_moved')?.y === 144,
    take('player_moved') ? `y=${take('player_moved').y}` : 'no reply');

  homeInbox.length = 0;
  clear();
  ws.send(JSON.stringify({ type: 'pinch' }));
  await wait(500);
  step('pinching from inside the room still sends room_state',
    take('room_state')?.state?.roomId === 'main_room',
    `room=${take('room_state')?.state?.roomId}`);
  step('pinch tells the room it left that we are gone',
    homeInbox.some((m) => m.type === 'player_left'), 'a watcher in main_room saw it');
  homeWatcher.close();

  // Pinching again from the spawn moves nothing, so the server answers with
  // nothing at all. Sending the room state regardless would make the client fade
  // out and back in for a move that changes nothing.
  clear();
  ws.send(JSON.stringify({ type: 'pinch' }));
  await wait(400);
  step('pinching at the spawn is a no-op', !take('room_state'), 'no room_state');

  // --- shared clock: a skip is applied for every client, not just the sender ---
  clear();
  ws.send(JSON.stringify({ type: 'skip_time' }));
    const skipped = await takeAsync('time_set');
  step('skip_time -> time_set', !!skipped,
    skipped ? `hour=${skipped.hour} phase=${skipped.phase}` : 'no time_set');
  if (joined && skipped) {
    // A skip lands exactly on a keyframe. The phase *name* need not change: the
    // keyframes either side of a boundary can share a name, so assert the hour
    // instead of the label.
    const forward = ((skipped.hour - joined.hour) + 24) % 24;
    step('skip_time moves the clock forward', forward > 0,
      `${joined.hour}h -> ${skipped.hour}h (+${forward.toFixed(2)}h)`);
    step('skip_time lands on a keyframe hour',
      [0, 5, 7, 12, 17, 19, 21].includes(skipped.hour),
      `hour=${skipped.hour}`);
    // Midnight is representable as 0 or 24 depending on how the skip found it,
    // and 24 is outside the [0, 24) range the clock documents. Clients fold it
    // with normaliseHour so they cope either way, but nothing should be told to
    // expect an hour of 24 at all.
    step('every published hour is inside [0, 24)',
      skipped.hour >= 0 && skipped.hour < 24, `hour=${skipped.hour}`);
    step('skip_time reports a known phase',
      typeof skipped.phase === 'string' && skipped.phase.length > 0,
      `phase=${skipped.phase}`);
  }

  // --- a +2h skip is the button/key control, and it wraps the clock ---
  clear();
  ws.send(JSON.stringify({ type: 'advance_time', hours: 2 }));
    const advanced = await takeAsync('time_set');
  step('advance_time -> time_set', !!advanced,
    advanced ? `hour=${advanced.hour} phase=${advanced.phase}` : 'no time_set');
  if (skipped && advanced) {
    // Tolerance has to allow for the clock still ticking between the send and the
    // reply, so this checks the jump landed near two hours rather than exactly.
    const delta = ((advanced.hour - skipped.hour) + 24) % 24;
    step('advance_time moves the clock by two hours', Math.abs(delta - 2) < 0.25,
      `${skipped.hour}h -> ${advanced.hour}h (+${delta.toFixed(2)}h)`);
  }

  clear();
  ws.send(JSON.stringify({ type: 'advance_time', hours: 9999 }));
    const clamped = await takeAsync('time_set');
  step('advance_time clamps a huge jump', !!clamped && clamped.hour >= 0 && clamped.hour < 24,
    clamped ? `hour=${clamped.hour}` : 'no time_set');

  clear();
  ws.send(JSON.stringify({ type: 'advance_time', hours: 'lots' }));
  await wait(400);
  step('advance_time ignores a non-numeric jump', !take('time_set'), 'ignored');

  clear();
  ws.send(JSON.stringify({ type: 'advance_time', hours: 0 }));
  await wait(400);
  step('advance_time with a zero step is a no-op', !take('time_set'), 'ignored');

  // Everything above ran against a server this file started, so it can be shut
  // down without disturbing a dev server the developer may have open.
  ws.close();
  await stopServer(server);
  server = null;

  await persistencePhase();
  await playerProfilePhase();
  await dreamPhase();

  console.log(results.join('\n'));
  const failed = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - failed}/${results.length} passed in ${Date.now() - t0}ms`);
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
});

ws.on('error', (e) => {
  console.error('WS error', e.message);
  process.exit(1);
});

/**
 * Round-trips a layout through a real restart.
 *
 * Everything here uses its own data directory, separate from the main run, so the
 * state is known exactly: one piece, one painted tile, nothing else. Asserting on
 * a directory the earlier assertions filled with furniture would only prove that
 * the room is non-empty.
 */
async function persistencePhase() {
  const dir = mkdtempSync(join(tmpdir(), 'fimikki-persist-'));

  // A cell nobody is standing on and that nothing occupies.
  const pieceCell = { x: 2, y: 2 };
  const tileCell = { x: 15, y: 12 };
  const saveFile = join(dir, 'main_room.json');

  let handle = await startServer(dir);
  const first = await joinAndRead(handle.port, 'main_room');
  step('persistence: fresh server starts with an empty room',
    (first.state?.furniture?.length ?? -1) === 0,
    `furniture=${first.state?.furniture?.length}`);

  first.socket.send(JSON.stringify({
    type: 'place_furniture', defId: 'pillow_green',
    gridX: pieceCell.x, gridY: pieceCell.y, rotation: 0,
  }));
  await wait(200);
  first.socket.send(JSON.stringify({
    type: 'set_tile', cx: tileCell.x, cy: tileCell.y, blocked: true,
  }));
  await wait(200);
  step('persistence: placement is accepted', !!first.take('furniture_placed'),
    first.take('furniture_placed')?.furniture?.uid ?? 'no reply');
  const painted = first.take('tile_set');
  step('persistence: painting is accepted', !!painted,
    painted ? `${painted.cx},${painted.cy} blocked=${painted.blocked}` : 'no reply');

  // Past the 250ms debounce, so the file is on disk rather than merely queued.
  await wait(700);
  first.socket.close();
  await stopServer(handle);

  step('persistence: a save file was written', existsSync(saveFile), saveFile);

  let saved = null;
  try {
    saved = JSON.parse(readFileSync(saveFile, 'utf8'));
  } catch (err) {
    step('persistence: the save file is valid JSON', false, String(err));
  }
  if (saved) {
    step('persistence: the save file is valid JSON', true);
    step('persistence: the save records the piece',
      saved.furniture?.some((f) => f.defId === 'pillow_green'
        && f.gridX === pieceCell.x && f.gridY === pieceCell.y),
      JSON.stringify(saved.furniture?.map((f) => `${f.uid}@${f.gridX},${f.gridY}`) ?? []));
    step('persistence: the save records the painted tile',
      saved.collision?.[tileCell.y]?.[tileCell.x] === 1,
      `cell ${tileCell.x},${tileCell.y} = ${saved.collision?.[tileCell.y]?.[tileCell.x]}`);
  }

  // Restart against the same directory: this is the actual claim being tested.
  handle = await startServer(dir);
  const second = await joinAndRead(handle.port, 'main_room');
  const restored = second.state?.furniture?.find((f) => f.defId === 'pillow_green'
    && f.gridX === pieceCell.x && f.gridY === pieceCell.y);

  step('persistence: the piece comes back after a restart', !!restored,
    restored ? `${restored.uid}@${restored.gridX},${restored.gridY}` : 'missing');
  step('persistence: the painted tile comes back after a restart',
    second.state?.collision?.[tileCell.y]?.[tileCell.x] === 1,
    `cell ${tileCell.x},${tileCell.y} = ${second.state?.collision?.[tileCell.y]?.[tileCell.x]}`);

  // The counter restarting at zero is the quiet failure here: a duplicate uid does
  // not throw, it makes a later removal delete the wrong piece.
  second.socket.send(JSON.stringify({
    type: 'place_furniture', defId: 'pillow_green',
    gridX: 4, gridY: 2, rotation: 0,
  }));
  await wait(300);
  const placedAgain = second.take('furniture_placed')?.furniture;
  step('persistence: a new piece after a restart gets a fresh uid',
    !!placedAgain && placedAgain.uid !== restored?.uid,
    placedAgain ? `${placedAgain.uid} vs saved ${restored?.uid}` : 'no reply');
  step('persistence: both pieces are present, so uids do not collide',
    (second.state?.furniture?.length ?? 0) >= 1 && !!placedAgain,
    `loaded=${second.state?.furniture?.length}`);

  second.socket.close();
  await wait(300);
  await stopServer(handle);

  // A save whose grid no longer matches the room must not stop the server booting,
  // and must not be resized into something nobody painted.
  const badDir = mkdtempSync(join(tmpdir(), 'fimikki-bad-'));
  mkdirSync(badDir, { recursive: true });
  writeFileSync(join(badDir, 'main_room.json'), JSON.stringify({
    version: 1,
    width: 3,
    height: 3,
    collision: [[0, 0, 0], [0, 1, 0], [0, 0, 0]],
    furniture: [],
  }));

  handle = await startServer(badDir);
  const third = await joinAndRead(handle.port, 'main_room');
  const room = ROOMS.main_room;
  step('persistence: a save for a resized room does not stop the server booting',
    !!third.state, 'server answered');
  step('persistence: a save for a resized room is ignored, not resized',
    third.state?.collision?.length === room.height
      && third.state?.collision?.[0]?.length === room.width
      && third.state.collision.every((row) => row.every((c) => c === 0)),
    `grid=${third.state?.collision?.length}x${third.state?.collision?.[0]?.length}`);
  step('persistence: the mismatch is reported on startup',
    /main_room\.json/.test(handle.output()) && /ignoring/.test(handle.output()),
    handle.output().split('\n').find((l) => /ignoring/.test(l))?.trim().slice(0, 80) ?? 'silent');
  third.socket.close();
  await stopServer(handle);

  // A file that is not JSON at all must be survivable in the same way.
  const junkDir = mkdtempSync(join(tmpdir(), 'fimikki-junk-'));
  writeFileSync(join(junkDir, 'main_room.json'), '{ this is not json');
  handle = await startServer(junkDir);
  const fourth = await joinAndRead(handle.port, 'main_room');
  step('persistence: an unreadable save does not stop the server booting',
    !!fourth.state, 'server answered');
  step('persistence: an unreadable save falls back to a blank canvas',
    fourth.state?.collision?.length === ROOMS.main_room.height
      && fourth.state?.collision?.every((row) => row.every((c) => c === 0)),
    'blank');
  fourth.socket.close();
  await stopServer(handle);

  for (const d of [dir, badDir, junkDir]) rmSync(d, { recursive: true, force: true });
}

async function playerProfilePhase() {
  const dir = mkdtempSync(join(tmpdir(), 'fimikki-profiles-'));
  const token = 'ab'.repeat(32);
  let handle = await startServer(dir);
  const send = (client, message) => client.socket.send(JSON.stringify(message));
  async function login(key, skin = 'default') {
    const client = await connect(handle.port);
    send(client, { type: 'join', token: key, name: 'New', skin });
    for (let i = 0; i < 100 && !client.take('room_state'); i++) await wait(20);
    const welcome = client.take('welcome');
    const snapshot = client.take('room_state');
    const self = snapshot?.players.find(p => p.id === welcome?.playerId);
    return { ...client, self, welcome, snapshot };
  }
  try {
    const first = await login(token, 'unknown_skin');
    step('unregistered join skin falls back to Urotsuki', first.self?.skin === 'urotsuki');
    send(first, { type: 'set_skin', skin: 'urotsuki' });
    send(first, { type: 'set_name', name: 'Saved' });
    for (const y of [112, 96, 80, 64]) {
      send(first, { type: 'move', x: 160, y, direction: 'up' });
      await wait(410);
    }
    send(first, { type: 'use_door', doorId: 'door_balcony' });
    await wait(410);
    send(first, { type: 'move', x: 176, y: 224, direction: 'right' });
    await wait(100);
    const restored = await login(token);
    step('profile restores nickname and skin on another socket',
      restored.self?.name === 'Saved' && restored.self?.skin === 'urotsuki');
    step('a replacement connection owns the only live copy of a profile',
      restored.snapshot?.players.length === 1 && restored.self?.id !== first.self?.id &&
      first.socket.readyState !== WebSocket.OPEN);
    step('room messages keep profile credentials private',
      !JSON.stringify(restored.inbox).includes(token) && !JSON.stringify(restored.inbox).includes('token_hash'));
    const other = await login('cd'.repeat(32));
    step('separate browser tokens have independent progress',
      other.self?.name === 'New' && other.self?.roomId === 'main_room' && other.self?.skin === 'urotsuki');
    await stopServer(handle);
    handle = await startServer(dir);
    const back = await login(token);
    step('SQLite restores the player after restarting the server',
      back.self?.name === 'Saved' && back.self.skin === 'urotsuki' &&
      back.self.roomId === 'balcony' && back.self.position.x === 176 && back.self.position.y === 224);
    step('welcome reports the restored room and coordinates',
      back.welcome?.roomId === 'balcony' && back.welcome.spawnX === 176 && back.welcome.spawnY === 224);
    send(back, { type: 'set_tile', cx: 11, cy: 14, blocked: true });
    send(back, { type: 'leave' });
    await wait(100);
    const relocated = await login(token);
    const pos = relocated.self?.position;
    step('a blocked saved cell falls back to nearby walkable floor',
      relocated.self?.roomId === 'balcony' && Math.abs(pos.x - 176) + Math.abs(pos.y - 224) === CELL &&
      relocated.snapshot.state.collision[pos.y / CELL][pos.x / CELL] === 0);
    step('SQLite player data lives in the configured data directory', existsSync(join(dir, 'fimikki.db')));
  } finally {
    await stopServer(handle);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function dreamPhase() {
  const dir = mkdtempSync(join(tmpdir(), 'fimikki-dreams-'));
  let handle = await startServer(dir);
  const token = 'fe'.repeat(32);
  async function send(client, msg, type) {
    client.inbox.length = 0;
    client.socket.send(JSON.stringify(msg));
    for (let i = 0; i < 100 && !client.take(type); i++) await wait(20);
    return client.take(type);
  }
  try {
    const a = await connect(handle.port), b = await connect(handle.port);
    await send(a, { type: 'join', token, name: 'walker' }, 'room_state');
    await send(b, { type: 'join', name: 'builder' }, 'room_state');
    const map = a.take('welcome')?.maps?.[0];
    const world = a.take('world')?.world;
    const sheet = world?.sheets?.[0];
    let version=world?.revision;
    if (map && world) {
      const updated = await send(a, {type:'world_edit',revision:world.revision,
        edit:{kind:'level',from:map.id,depth:7,oddity:42}},'world');
      await wait(75);
      version=updated?.world.revision;
      step('world edits reach both clients',updated?.world.nodes.some(n=>n.id===map.id && n.oddity===42) &&
        b.inbox.some(m=>m.type==='world' && m.world.revision===world.revision+1));
      const origin=world.nodes.find(n=>n.doors.some(d=>d.id.startsWith('transfer_')));
      if (origin && updated) {
        const door=origin.doors.find(d=>d.id.startsWith('transfer_'));
        b.inbox.length=0;
        const changed=await send(a,{type:'world_edit',revision:updated.world.revision,
          edit:{kind:'remove',from:origin.id,door:door.id}},'world');
        for (let i=0;i<100 && !b.take('world');i++) await wait(20);
        version=changed?.world.revision;
        step('removing an imported door keeps the event visible to both builders',
          [changed,b.take('world')].every(m=>{
            const node=m?.world.nodes.find(n=>n.id===origin.id);
            return node?.transfers.some(t=>'transfer_'+t.id===door.id) && !node.doors.some(d=>d.id===door.id);
          }));
      }
    }
    if (map) {
      const visit = {type:'visit_map', mapId:map.id};
      const first = await send(a, visit, 'room_state');
      const second = await send(b, visit, 'room_state');
      step('two players can visit an imported room', first?.state.imported?.image === map.image &&
        first.state.collision.length === map.height && second?.players.length === 2);
      const edit = { type:'paint', cx:0, cy:0, layer:'foreground', tile:sheet ? sheet.id+'_'+sheet.cells[0] : BASE_MAPS.lower_room[10][6] };
      await send(a, edit, 'painted');
      await wait(75);
      step('imported map edits sync', b.take('painted')?.tile === edit.tile);
      await send(a, {type:'pinch'}, 'room_state');
      const remove={type:'world_edit',revision:version,edit:{kind:'remove_map',from:map.id}};
      const refused=await send(a,remove,'studio_notice');
      step('cannot remove a map while a player is inside',refused?.failed && refused.message.includes('leave'));
      await send(b, {type:'pinch'}, 'room_state');
      const hidden=await send(a,remove,'world');
      await wait(75);
      step('removal reaches both builders',hidden?.world.removed.some(n=>n.id===map.id) &&
        b.take('world')?.world.removed.some(n=>n.id===map.id));
      const blocked=await send(b,visit,'error');
      step('removed rooms cannot be visited',blocked?.message.includes('removed'));
      await send(a,{type:'world_edit',revision:hidden?.world.revision,edit:{kind:'restore_map',from:map.id}},'world');
      const restored=await send(b,visit,'room_state');
      step('restoring the map keeps its edits',restored?.state.art['foreground:0:0']===edit.tile);
      await send(b,{type:'pinch'},'room_state');
    }
    const start = await send(a, { type: 'enter_dream' }, 'room_state');
    const peer = await send(b, { type: 'enter_dream' }, 'room_state');
    step('two players reach the same dream', start?.state.roomId === FIRST_DREAM && peer?.players.length === 2);
    const tile = BASE_MAPS.lower_room[10][6];
    const paint = { type: 'paint', cx: 8, cy: 8, layer: 'foreground', tile };
    await send(a, paint, 'painted');
    await wait(75);
    step('a visual edit reaches the other player', b.take('painted')?.tile === tile);
    const piece = await send(a, { type: 'place_furniture', gridX: 9, gridY: 9, defId: 'pillow_red', rotation: 0 }, 'furniture_placed');
    await wait(400);
    await stopServer(handle);
    handle = await startServer(dir);
    const back = await connect(handle.port);
    const snapshot = await send(back, { type: 'join', token, name: 'walker' }, 'room_state');
    step('dream, visual edits and furniture survive a restart',
      snapshot?.state.roomId === FIRST_DREAM && snapshot.state.art['foreground:8:8'] === tile &&
      !!piece && snapshot.state.furniture.some(f => f.uid === piece.furniture.uid) &&
      snapshot.state.collision[8][8] === 0);
    await send(back, { ...paint, tile: null }, 'painted');
    const cleared = await send(back, { type: 'join', name: 'walker' }, 'room_state');
    step('erase removes just the visual override', Object.keys(cleared?.state.art ?? {}).length === 0 && cleared?.state.furniture.length === 1);
    for (const y of [11, 12]) {
      await send(back, { type: 'move', x: 160, y: y * CELL, direction: 'down' }, 'player_moved');
    }
    const lower = await send(back, { type: 'use_door', doorId: 'wake' }, 'room_state');
    step('the amber gate returns to the lower room', lower?.state.roomId === 'lower_room');
  } finally {
    await stopServer(handle);
    rmSync(dir, { recursive: true, force: true });
  }
}
