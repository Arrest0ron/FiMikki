import {mapFields,programs} from './lcf.mjs';
import {pageMatches,trace} from './event-defaults.mjs';
import {join} from 'node:path';
import {readdirSync,readFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

export function mapMusic(id,music) {
  const seen=new Set();
  while (music?.has(id) && !seen.has(id)) {
    seen.add(id);
    const {parent,mode,...cue}=music.get(id);
    if (mode===2) return {mode:seen.size>1?'parent':'map',cue};
    if (mode===1) return {mode:'event'};
    id=parent;
  }
  return {mode:'unknown'};
}

function active(pages) {
  for (let i=pages.length-1;i>=0;i--) {
    const match=pageMatches(pages[i]);
    if (match!==false) return match ? pages[i] : undefined;
  }
}

function listen(page,direction,context) {
  let cue,saved,arrival,before,fadeOut;
  trace(page.commands,direction,{...context,
    onMusic(cmd) {
      if (!cmd) { cue=undefined; return; }
      const {code,args,text}=cmd;
      if (code===11530) saved=cue;
      if (code===11540) cue=saved;
      if (code===11520) {
        fadeOut=args[0];
        cue={name:'(OFF)'};
      }
      if (code===11510) {
        const [fade=0,volume=100,pitch=100,pan=50,variable=0]=args;
        cue=variable ? undefined : {name:context.decoder.decode(text),fade,volume,pitch,pan};
      }
    },
    onTransfer(dest) {
      if (arrival) return false;
      arrival=dest;
      before=cue;
      cue=undefined;
      return true;
    }
  });
  return {cue,before,arrival,fadeOut};
}

export function analyzeMusic(id,room,local,db) {
  const result=mapMusic(id,db.music);
  const context={...db,local};
  const startup=new Map();
  for (const pages of local.values()) {
    const page=active(pages);
    if (!page || page.trigger<3) continue;
    const {cue,arrival}=listen(page,undefined,context);
    if (!arrival && cue) startup.set(JSON.stringify(cue),cue);
  }
  if (startup.size===1) {
    result.cue=[...startup.values()][0];
    result.mode='startup';
  }
  const routes={};
  for (const door of room.doors) {
    const page=active(local.get(Number(door.id.replace('transfer_',''))) ?? []);
    if (!page) continue;
    const options=new Map();
    for (const facing of door.directions ?? ['up','right','down','left']) {
      const {cue,before,arrival,fadeOut}=listen(page,['up','right','down','left'].indexOf(facing),context);
      if (!arrival || 'lmu_'+arrival.target!==door.targetRoomId || arrival.tx!==door.targetGridX || arrival.ty!==door.targetGridY) continue;
      const change={cue,before,fadeOut};
      options.set(JSON.stringify(change),change);
    }
    if (options.size===1) {
      const change=[...options.values()][0];
      if (change.cue || change.before || change.fadeOut) routes[door.id]=change;
    }
  }
  return {...result,routes};
}

function key(name) {
  return name.normalize('NFKC').toLowerCase().replace(/\.(mp3|wav|mid|midi|ogg)$/,'');
}

export async function importMusic(rooms,root,files,db,output) {
  const folder=join(root,'Music'), out=join(output,'music');
  if (!existsSync(folder)) return;
  const source=new Map();
  for (const f of readdirSync(folder)) if (/\.(mp3|wav|mid|midi|ogg)$/i.test(f)) source.set(key(f),f);
  mkdirSync(out,{recursive:true});
  const cache=new Map();
  async function convert(cue) {
    if (!cue || cue.name==='(OFF)') return;
    const file=source.get(key(cue.name));
    if (!file) { cue.missing=true; return; }
    if (!cache.has(file)) {
      try {
        const path=join(folder,file),bytes=readFileSync(path);
        const midi=/\.midi?$/i.test(file);
        const hash=createHash('sha256').update(bytes).update(midi ? process.env.FIMIKKI_SOUNDFONT || 'gm.dls' : '').digest('hex').slice(0,20);
        const name=hash+'.mp3',dest=join(out,name);
        if (!existsSync(dest)) {
          const input=midi ? await (await import('./midi.mjs')).renderMidi(bytes) : undefined;
          const args=midi ? ['-f','f32le','-ar','32000','-ac','2','-i','pipe:0'] : ['-i',path];
          const proc=spawnSync('ffmpeg',['-v','error',...args,'-vn','-map_metadata','-1','-c:a','libmp3lame','-q:a','3','-f','mp3','pipe:1'],
            {input,windowsHide:true,timeout:120000,maxBuffer:64*1024*1024});
          if (proc.error || proc.status!==0 || !proc.stdout.length) throw proc.error ?? Error(proc.stderr.toString());
          writeFileSync(dest,proc.stdout);
        }
        cache.set(file,'/imports/music/'+name);
      } catch(error) {
        console.error('Music unavailable',file,error.message);
        cache.set(file,null);
      }
    }
    cue.url=cache.get(file);
    if (!cue.url) cue.missing=true;
  }
  for (const [id,room] of Object.entries(rooms)) {
    if (!files.has(+id)) continue;
    const {fields}=mapFields(join(root,files.get(+id)));
    const music=analyzeMusic(+id,room,programs(fields).local,db);
    await convert(music.cue);
    for (const route of Object.values(music.routes)) {
      await convert(route.before);
      await convert(route.cue);
    }
    room.music=music;
  }
}
