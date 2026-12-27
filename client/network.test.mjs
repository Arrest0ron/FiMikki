import { browserIdentity } from './src/network/identity.ts';
import assert from 'node:assert/strict';
import { RoomInbox } from './src/network/messages.ts';

const commits = [];
const local = { id: 'me', position: { x: 32, y: 0 }, direction: 'right' };
const snaps = [];
const game = {
  playerId: local.id, localPlayer: local, players: new Map([[local.id, local]]),
  applyRoomState(snapshot, commit) { commits.push(commit); },
  playerRenderer: { renderAll() {}, forget() {}, retarget() {} },
  input: { syncToPosition(x, y) { snaps.push([x, y]); } },
  setSitting(id, sitting, seatUid) { this.players.get(id).seatUid = seatUid; },
  ui: { addRenameLine() {} },
};
const inbox = new RoomInbox(game);
const join = id => inbox.receive({ type: 'player_joined', player: { id, sitting: true, seatUid: 'chair' } });
inbox.receive({ type: 'room_state' });
join('old');
inbox.receive({ type: 'room_state' });
join('guest');
inbox.receive({ type: 'player_skin', playerId: 'guest', skin: 'urotsuki' });
inbox.receive({ type: 'player_renamed', playerId: 'guest', name: 'New name' });
join('gone');
inbox.receive({ type: 'player_left', playerId: 'gone' });
commits[0]();
assert.equal(game.players.size, 1);
commits[1]();
assert.deepEqual([...game.players.keys()], ['me', 'guest']);
assert.equal(game.players.get('guest').skin, 'urotsuki');
assert.equal(game.players.get('guest').seatUid, 'chair');
assert.equal(game.players.get('guest').name, 'New name');
inbox.receive({ type: 'player_renamed', playerId: 'me', name: 'Remember me' });
assert.equal(game.joinName, 'Remember me');
const move = { type: 'player_moved', playerId: 'me', x: 16, y: 0, direction: 'left' };
inbox.receive(move);
inbox.receive({ type: 'player_stopped', playerId: 'me', direction: 'left' });
assert.equal(local.position.x, 32);
assert.equal(local.direction, 'right');
assert.equal(snaps.length, 0);
inbox.receive({ ...move, correction: true });
assert.deepEqual(snaps, [[16, 0]]);
assert.equal(local.position.x, 16);
inbox.receive({ type: 'room_state' });
join('disconnected');
inbox.reset();
commits[2]();
assert.equal(game.players.has('disconnected'), false);
console.log('Client room ordering, seat, reconnect name and movement checks passed');

const storage = new Map();
globalThis.window = { localStorage: {
  getItem: key => storage.get(key),
  setItem: (key, value) => storage.set(key, value),
} };
const original = browserIdentity();
assert.match(original.token, /^[0-9a-f]{64}$/);
assert.equal(original.persistent, true);
assert.deepEqual(browserIdentity(), original);
storage.clear();
assert.notEqual(browserIdentity().token, original.token);
Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } });
assert.equal(browserIdentity().persistent, false);
console.log('Browser token checks passed');
