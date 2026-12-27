import {readFileSync} from 'node:fs';
import {BasicMIDI,SoundBankLoader,SpessaSynthProcessor,SpessaSynthSequencer} from 'spessasynth_core';

let bank;
export async function renderMidi(bytes) {
  const path=process.env.FIMIKKI_SOUNDFONT || 'C:/Windows/System32/drivers/gm.dls';
  const buffer=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  const midi=BasicMIDI.fromArrayBuffer(buffer(bytes));
  if (!(midi.duration>0 && midi.duration<=900)) throw Error('Unsupported MIDI duration');
  const rate=32000, frames=Math.ceil(midi.duration*rate);
  const synth=new SpessaSynthProcessor(rate);
  await synth.ready;
  bank ??= SoundBankLoader.fromArrayBuffer(buffer(readFileSync(path)));
  synth.soundBankManager.addSoundBank(bank,'instruments');
  const seq=new SpessaSynthSequencer(synth);
  seq.loadNewSongList([midi]);
  seq.loopCount=0;
  seq.play();
  const pcm=new Float32Array(frames*2);
  const left=new Float32Array(128),right=new Float32Array(128);
  let peak=0;
  for (let offset=0;offset<frames;offset+=128) {
    left.fill(0); right.fill(0);
    seq.processTick();
    synth.process(left,right,0,128);
    for (let i=0;i<Math.min(128,frames-offset);i++) {
      pcm[2*(offset+i)]=left[i];
      pcm[2*(offset+i)+1]=right[i];
      peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
    }
  }
  if (!(peak>0)) throw Error('MIDI rendered without audio');
  for (let i=0;i<pcm.length;i++) pcm[i]*=0.9/peak;
  return Buffer.from(pcm.buffer);
}
