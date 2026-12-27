import assert from 'node:assert/strict';
import { canStep, paintCollision, ROOMS, STEP_DURATION_MS, MAP_CELL } from '@fimikki/shared';
import { acceptStep } from './dist/movement.js';

const player = { position: { x: 0, y: 0 } };
function step(now) {
  const move = { type: 'move', x: player.position.x + MAP_CELL, y: 0, direction: 'right' };
  const accepted = acceptStep(player, move, ROOMS.main_room, [], now);
  if (accepted) player.position.x = move.x;
  return accepted;
}
assert.equal(step(0), true);
assert.equal(step(0), true, 'allow one delayed step');
assert.equal(step(0), false, 'bound bursts');
assert.equal(step(STEP_DURATION_MS - 1), false);
assert.equal(step(STEP_DURATION_MS), true);
assert.equal(step(10 * STEP_DURATION_MS), true);
assert.equal(step(10 * STEP_DURATION_MS), true);
assert.equal(step(10 * STEP_DURATION_MS), false, 'idle time cannot accumulate extra steps');
const room={width:2,height:1,collision:[[0,0]],passages:{0:8,1:2}};
const right={type:'move',direction:'right',x:MAP_CELL,y:0};
const p={position:{x:0,y:0}};
assert.equal(acceptStep(p,right,room,[]),false,'source edge');
room.passages={0:4,1:8};
assert.equal(acceptStep(p,right,room,[]),false,'arrival edge');
paintCollision(room,1,0,false);
assert.equal(acceptStep(p,right,room,[]),true);
assert.equal(canStep(room,1,0,0,0),true);
paintCollision(room,0,0,true);
assert.equal(canStep(room,1,0,0,0),false);
console.log('Movement timing and directional collision checks passed');
