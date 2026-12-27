import {musicLibrary,type MusicCue,type WorldNode} from '@fimikki/shared';
import {musicFor} from '../audio/manifest.js';
import type {AudioManager} from '../audio/Audio.js';

export function musicEditor(room:WorldNode,nodes:WorldNode[],audio:AudioManager,save:(cue:MusicCue|null)=>void) {
  const panel=document.createElement('details');
  panel.className='music-editor';
  const summary=document.createElement('summary');
  const library=musicLibrary(nodes);
  const builtin=musicFor(room.id);
  const original=room.music?.cue ?? (builtin ? library.get('/audio/'+builtin+'.mp3') : undefined);
  const label=(c?:MusicCue)=>c?.missing ? c.name+' (missing)' : c?.name==='(OFF)' ? 'Silence' : c?.name ?? 'Event controlled';
  const current=room.musicOverride ?? original;
  summary.textContent='♫  Room music  ·  '+label(current)+(room.musicOverride?'  ·  Override':'');
  const info=document.createElement('p');
  const incoming=new Set<string>();
  for (const n of nodes) for (const d of n.doors) {
    if (d.targetRoomId!==room.id) continue;
    const cue=n.music?.routes[d.id]?.cue;
    if (cue) incoming.add(label(cue));
  }
  info.textContent='Original · '+label(original)+(room.music ? ' ('+room.music.mode+')':'')+
    (incoming.size?'   /   On arrival · '+[...incoming].join(', '):'');
  const bar=document.createElement('div');
  bar.className='bar';
  const select=document.createElement('select');
  select.setAttribute('aria-label','Room soundtrack');
  select.add(new Option('Silence',''));
  for (const [url,cue] of [...library].sort((a,b)=>a[1].name.localeCompare(b[1].name)))
    select.add(new Option(cue.name,url));
  select.value=current?.url ?? '';
  const fields=document.createElement('div');
  fields.className='music-fields';
  function field(text:string,min:number,max:number) {
    const label=document.createElement('label');
    const input=document.createElement('input');
    input.type='number'; input.min=String(min);input.max=String(max);input.required=true;
    label.append(text,input);
    fields.append(label);
    return input;
  }
  const volume=field('Volume %',0,100),pitch=field('Pitch %',10,200),pan=field('Pan · L 0 – 100 R',0,100),fade=field('Fade in · ms',0,60000);
  function settings(c?:MusicCue) {
    volume.value=String(c?.volume ?? 100);
    pitch.value=String(c?.pitch ?? 100);
    pan.value=String(c?.pan ?? 50);
    fade.value=String(c?.fade ?? 0);
    fields.hidden=!select.value;
  }
  settings(current);
  function read():MusicCue|undefined {
    const item=library.get(select.value);
    if (!item) return {name:'(OFF)'};
    if (![volume,pitch,pan,fade].every(f=>f.reportValidity())) return;
    return {name:item.name,url:item.url,volume:+volume.value,pitch:+pitch.value,pan:+pan.value,fade:+fade.value};
  }
  function button(text:string,click:()=>void) {
    const b=document.createElement('button');
    b.textContent=text;b.onclick=click;return b;
  }
  let playing=false;
  const preview=button('Preview',()=>{
    if (playing) return stop();
    const cue=read();
    if (cue) {audio.previewMusic(cue);playing=true;preview.textContent='Stop preview';}
  });
  function stop() {
    audio.endPreview();playing=false;preview.textContent='Preview';
  }
  select.onchange=()=>{stop();settings(library.get(select.value));};
  fields.onchange=()=>{if (playing) {const cue=read();if (cue) audio.previewMusic(cue);}};
  panel.ontoggle=()=>{if (!panel.open) stop();};
  const apply=button('Save music',()=>{const cue=read();if (cue) {stop();save(cue);}});
  apply.className='accent';
  const reset=button('Restore original',()=>{stop();save(null);});
  reset.disabled=!room.musicOverride;
  bar.append(select,preview,apply,reset);
  panel.append(summary,info,bar,fields);
  return panel;
}
