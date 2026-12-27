import assert from 'node:assert/strict';
import { generateDream, FIRST_DREAM, ROOMS, tileAt, applyPaint, validPaint, readArt, BASE_MAPS } from '@fimikki/shared';

for (const depth of [1, 2, 3, 5, 9, 15, 30, 101, 250, 100000]) {
  for (const lane of new Set([0, Math.floor(depth / 2), depth - 1])) {
    const room = generateDream('dream_v1_' + depth + '_' + lane);
    assert.deepEqual(room, generateDream(room.id));
    const queue = [[room.spawnX, room.spawnY]];
    const seen = new Set();
    for (const [x, y] of queue) {
      if (seen.has(x + ',' + y) || room.collision[y]?.[x] !== 0) continue;
      seen.add(x + ',' + y);
      assert.ok(room.baseTiles[y][x]);
      queue.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
    }
    for (const door of room.doors) {
      assert.ok(seen.has(door.gridX + ',' + door.gridY), 'reachable gate ' + room.id);
      const next = ROOMS[door.targetRoomId] ?? generateDream(door.targetRoomId);
      assert.equal(next.collision[door.targetGridY][door.targetGridX], 0);
      assert.ok(next.doors.some(reverse => reverse.targetRoomId === room.id));
    }
  }
}
const room = generateDream(FIRST_DREAM);
const exit = (source, n) => generateDream(source.doors[n].targetRoomId);
assert.equal(exit(exit(room, 0), 1).id, exit(exit(room, 1), 0).id);
const paint = { layer: 'ground', cx: 9, cy: 9, tile: BASE_MAPS.lower_room[10][6] };
const original = tileAt(room, paint);
assert.notEqual(original, paint.tile);
assert.ok(validPaint(room, paint));
for (const bad of [{ cx: 3.2 }, { cy: 15 }, { layer: 'wrong' }, { tile: '__proto__' }])
  assert.equal(validPaint(room, { ...paint, ...bad }), false);
applyPaint(room, paint);
assert.equal(tileAt(room, paint), paint.tile);
assert.deepEqual(readArt(room, { ...room.art, 'foreground:0:1': 'unknown' }), room.art);
applyPaint(room, { ...paint, tile: null });
assert.equal(tileAt(room, paint), original);
assert.deepEqual(room.art, {});
console.log('Dream routes, connectivity, tile validation and restoration passed');
