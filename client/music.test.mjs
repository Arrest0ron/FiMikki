import assert from 'node:assert/strict';
import {AudioManager} from './src/audio/Audio.ts';
import {setImmediate as tick} from 'node:timers/promises';

let starts=0,stops=0,requests=0;
function node(){
  return {connect:other=>other,disconnect(){},start(){starts++},stop(){stops++},
    gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}},
    pan:{},playbackRate:{}};
}
globalThis.window={AudioContext:class {
  state='running';currentTime=1;
  createGain=node; createBufferSource=node; createStereoPanner=node;
  async decodeAudioData(){return {}}
}};
globalThis.fetch=async()=>{requests++;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(8)}};
const audio=new AudioManager();
const cue={name:'test',url:'/imports/music/test.mp3',volume:50};
const rooms=[{id:'one',music:{cue}},{id:'two',music:{mode:'event'}}];
audio.updateMusic(rooms);
assert.equal(requests,0);
audio.music('one');
await tick();
audio.music('two',{cue:{...cue,volume:70}});
await tick();
assert.deepEqual([requests,starts,stops],[1,1,0]);
audio.previewMusic({name:'(OFF)'});
audio.endPreview();
await tick();
assert.deepEqual([requests,starts,stops],[1,2,1]);
audio.updateMusic([rooms[0],{...rooms[1],musicOverride:{name:'(OFF)'}}]);
assert.equal(stops,2);
audio.updateMusic(rooms);
await tick();
assert.equal(starts,3);
audio.music('one',{cue:{...cue,url:'/imports/music/slow.mp3'}});
audio.music('two',{cue:{name:'(OFF)'}});
await tick();
assert.equal(starts,3);
console.log('Lazy playback, same-track continuity, preview, live reset and stale loads passed');
