import type {WorldNode,MusicChange,MusicCue} from '@fimikki/shared';
/**
 * Sound playback for short one-shot effects.
 *
 * Uses the Web Audio API directly rather than an <audio> element or a library:
 * decoding to an AudioBuffer up front means playback is instant, whereas an
 * <audio> element would have to fetch and buffer on first play. That matters for
 * footsteps, which are triggered on a fixed 400ms step cadence and would
 * audibly lag if the buffer were still arriving.
 *
 * The AudioContext starts suspended until a user gesture, per browser autoplay
 * policy, so `unlock` is called from the first real input.
 *
 * Which clips exist, and which get preloaded, lives in `manifest.ts` so the test
 * suite can check the list against the files on disk and against the call sites
 * in this file. This file is the part that needs a real browser.
 */

import {
  PRELOAD,
  footstepFor,
  musicFor,
  transitionCues,
  DOOR_CLOSE_DELAY_MS,
  type Transition,
} from './manifest.js';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private gain: GainNode | null = null;
  private ready: Promise<void> | null = null;

  private wantedMusic?:MusicCue;

  /** 0..1 master volume. */
  volume = 0.6;

  /**
   * Music sits well under the one-shot effects, which have to stay punchy to be
   * heard over it. Scaled by the master volume, so the volume control moves both.
   */
  musicVolume = 0.3;

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this.volume;
    this.gain.connect(this.ctx.destination);
    return this.ctx;
  }

  /** Decodes the preloaded clips. Safe to call more than once. */
  load(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const ctx = this.context();
      if (!ctx) return;
      await Promise.all(
        PRELOAD.map(async (name) => {
          try {
            const res = await fetch(`/audio/${name}.mp3`);
            if (!res.ok) return;
            this.buffers.set(name, await ctx.decodeAudioData(await res.arrayBuffer()));
          } catch (e) {
            console.warn(`audio: could not load ${name}`, e);
          }
        })
      );
    })();
    return this.ready;
  }

  /** The footstep clip for a room, e.g. 20 -> "footstep_020". */
  footstepFor(roomId: string | null): string {
    return footstepFor(roomId);
  }

  /** Plays the room's footstep. One shot per completed step. */
  footstep(roomId: string | null) {
    this.play(this.footstepFor(roomId));
  }

  /** Resumes the context, which browsers leave suspended until a gesture. */
  unlock() {
    const ctx = this.context();
    if (!ctx || ctx.state !== 'suspended') return;
    void ctx.resume().then(() => {
      // The room's track was requested before the context was allowed to play,
      // so start it now that sound is actually permitted.
      if (!this.previewing) void this.startMusic(this.wantedMusic);
    });
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gain) this.gain.gain.value = this.volume;
  }

  play(name: string, opts: { volume?: number; rate?: number; delay?: number } = {}) {
    // Stagger rather than schedule against the audio clock: these are short cues
    // that follow an action, not music that has to land sample-accurately. Re-entering
    // without the delay lets the suspended-context check below still guard it, which
    // it could not do from inside a timer.
    if (opts.delay) {
      const { delay, ...rest } = opts;
      setTimeout(() => this.play(name, rest), delay);
      return;
    }
    const ctx = this.context();
    const buffer = this.buffers.get(name);
    if (!ctx || !buffer) return;
    if (ctx.state === 'suspended') return; // nothing audible before a gesture

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = opts.rate ?? 1;

    if (opts.volume === undefined || opts.volume === 1) {
      source.connect(this.gain!);
    } else {
      const trim = ctx.createGain();
      trim.gain.value = opts.volume;
      source.connect(trim);
      trim.connect(this.gain!);
    }
    source.start();
  }

  /**
   * The sounds for walking from one space to another.
   *
   * A door opens on arrival and then closes behind you, so the pair is staggered
   * rather than fired together. `kind` is passed in rather than detected here,
   * because the client cannot tell a doorway from a bare teleport trigger, and
   * guessing would mean playing a door sound in the middle of open ground.
   */
  transition(kind: Transition, roomId: string | null) {
    const cues = transitionCues(kind, roomId);
    const close = cues.pop();
    for (const name of cues) this.play(name);
    if (close) this.play(close, { delay: DOOR_CLOSE_DELAY_MS, volume: 0.8 });
  }

  /**
   * Answer to the interact key, so pressing it is never silent.
   *
   * The two cases are deliberately far apart in volume. Facing something you can
   * use is rare and should register; facing nothing is the common case, and it
   * sits far back so the key confirms itself without becoming the loudest thing
   * in the room.
   */
  interact(ok: boolean) {
    if (ok) this.play('confirm');
    else this.play('cancel', { volume: 0.18 });
  }

  /**
   * Cushion-and-settling cue for the sit pose. Used for sitting down and for
   * standing back up, which are the same motion in opposite directions, so one
   * clip covers both without a second near-duplicate file.
   */
  sit() {
    this.play('bed_enter', { volume: 0.5 });
  }

  /**
   * The cheek pinch. Deliberately not trimmed much: it is the whole point of the
   * action, and the animation is short enough that the sound has to carry it on
   * its own rather than sit under whatever else the room is doing.
   */
  pinch() {
    this.play('cheek_pinch', { volume: 0.8 });
  }

  private rooms=new Map<string,WorldNode>();
  private currentId:string|null=null;
  private arrival?:MusicChange;
  private inherited?:MusicCue;
  private sequence=0;
  private active?:{source:AudioBufferSourceNode;trim:GainNode;pan:StereoPannerNode;url:string};
  private request?:AbortController;
  private previewing=false;
  private lastBuffer?:{url:string;buffer:AudioBuffer};

  updateMusic(nodes:WorldNode[]) {
    const previous=this.rooms.get(this.currentId ?? '');
    this.rooms=new Map(nodes.map(n=>[n.id,n]));
    if (!this.currentId) return;
    const current=this.rooms.get(this.currentId);
    if (JSON.stringify([previous?.musicOverride,previous?.music?.cue])!==
        JSON.stringify([current?.musicOverride,current?.music?.cue]))
      this.music(this.currentId,this.arrival,true);
  }

  music(roomId:string|null,arrival?:MusicChange,refresh=false) {
    if (!refresh && this.currentId===roomId && !arrival && this.arrival) return;
    if (!refresh) this.inherited=this.wantedMusic;
    this.currentId=roomId;
    this.arrival=arrival;
    const node=this.rooms.get(roomId ?? '');
    const fallback=musicFor(roomId);
    const cue=node?.musicOverride ?? arrival?.cue ?? node?.music?.cue ?? arrival?.before;
    const keep=arrival && !cue && node?.music?.mode==='event';
    this.wantedMusic=cue ?? (fallback ? {name:fallback,url:'/audio/'+fallback+'.mp3'} :
      keep ? this.inherited : undefined);
    this.previewing=false;
    void this.startMusic(this.wantedMusic,arrival?.fadeOut);
  }

  previewMusic(cue:MusicCue) {
    this.previewing=true;
    this.unlock();
    void this.startMusic(cue);
  }

  endPreview() {
    if (!this.previewing) return;
    this.previewing=false;
    void this.startMusic(this.wantedMusic);
  }

  private async startMusic(cue?:MusicCue,fadeOut=120) {
    const seq=++this.sequence;
    this.request?.abort();
    const ctx=this.context();
    if (!ctx || ctx.state==='suspended' && !this.previewing) return;
    const url=cue?.url;
    const gain=this.musicVolume*(cue?.volume ?? 100)/100;
    const rate=(cue?.pitch ?? 100)/100;
    const balance=((cue?.pan ?? 50)-50)/50;
    if (url && this.active?.url===url) {
      const {source,trim,pan}=this.active;
      source.playbackRate.value=rate;
      pan.pan.value=balance;
      trim.gain.cancelScheduledValues(ctx.currentTime);
      trim.gain.setTargetAtTime(gain,ctx.currentTime,0.03);
      return;
    }
    if (this.active) {
      const {source,trim}=this.active;
      const end=ctx.currentTime+fadeOut/1000;
      trim.gain.cancelScheduledValues(ctx.currentTime);
      trim.gain.setValueAtTime(trim.gain.value,ctx.currentTime);
      trim.gain.linearRampToValueAtTime(0,end);
      source.stop(end);
      this.active=undefined;
    }
    if (!url) return;
    try {
      let buffer=this.lastBuffer?.url===url ? this.lastBuffer.buffer : undefined;
      if (!buffer) {
        this.request=new AbortController();
        const response=await fetch(url,{signal:this.request.signal});
        if (!response.ok) throw Error('Audio unavailable');
        buffer=await ctx.decodeAudioData(await response.arrayBuffer());
        if (seq!==this.sequence) return;
        this.lastBuffer={url,buffer};
      }
      const source=ctx.createBufferSource(),trim=ctx.createGain(),pan=ctx.createStereoPanner();
      source.buffer=buffer;
      source.loop=true;
      source.playbackRate.value=rate;
      pan.pan.value=balance;
      const fade=(cue.fade ?? 0)/1000;
      trim.gain.setValueAtTime(fade ? 0 : gain,ctx.currentTime);
      if (fade) trim.gain.linearRampToValueAtTime(gain,ctx.currentTime+fade);
      source.connect(trim).connect(pan).connect(this.gain!);
      source.onended=()=>{source.disconnect();trim.disconnect();pan.disconnect();};
      source.start();
      this.active={source,trim,pan,url};
    } catch (error) {
      if (seq===this.sequence) console.warn('Could not play music',url,error);
    }
  }
}
