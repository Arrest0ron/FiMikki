import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { musicLibrary, type MusicCue, ROOMS, SHEETS, doorAtCell, type World, type WorldEdit, type Door } from '@fimikki/shared';

import type { ImportedRoom } from './imports.js';

type Entry = { musicOverride?:MusicCue; removed?:boolean; depth:number; oddity:number; routes:Door[]; muted?:string[] };
type State = { revision:number; entries:Record<string,Entry> };
type Imports = Map<string,ImportedRoom>;
const integer = (n:number,max:number) => Number.isInteger(n) && n>=0 && n<=max;

export class WorldGraph {
  private state:State;
  private path:string;
  private base = new Map<string,Door[]>();

  constructor(dir:string, private imported:Imports, private open:(id:string,x:number,y:number)=>boolean) {
    mkdirSync(dir,{recursive:true});
    this.path = join(dir,'world-routes.json');
    this.state = existsSync(this.path) ? JSON.parse(readFileSync(this.path,'utf8')) : {revision:0,entries:{}};
    for (const room of Object.values(ROOMS)) {
      if (!room.dream && !imported.has(room.id)) this.base.set(room.id,room.doors);
    }
    this.refresh(imported);
  }

  refresh(raw:Imports) {
    for (const [id,room] of raw) {
      this.base.set(id,room.doors);
      const current=this.imported.get(id);
      if (current) current.music=room.music;
    }
    for (const id of this.base.keys()) {
      this.state.entries[id] ??= {depth:raw.get(id)?.importDepth ?? 0,oddity:0,routes:[]};
    }
    this.apply();
  }

  removed(id:string) {
    return this.imported.has(id) && this.state.entries[id]?.removed===true;
  }

  private apply() {
    for (const [id,base] of this.base) {
      const custom = this.state.entries[id].routes.filter(d=>this.base.has(d.targetRoomId) && !this.removed(d.targetRoomId));
      const muted = this.state.entries[id].muted ?? [];
      const doors = this.removed(id) ? [] : [...custom,...base.filter(d=>!this.removed(d.targetRoomId) && !muted.includes(d.id) &&
        !custom.some(c=>c.gridX===d.gridX && c.gridY===d.gridY))];
      // Painted collision overrides the imported seed. A touch event on a
      // newly opened tile can now activate by walking into it.
      for (const door of doors) if (door.touch) {
        door.interact=ROOMS[id].collision[door.gridY]?.[door.gridX]!==0;
      }
      ROOMS[id].doors = doors;
      const map = this.imported.get(id);
      if (map) map.doors = doors;
    }
  }

  snapshot():World {
    const removed=[...this.imported.values()].filter(m=>this.removed(m.id))
      .map(({id,name,image,width,height})=>({id,name,image,width,height}));
    const nodes = [...this.base.keys()].filter(id=>!this.removed(id)).map(id=>{
      const {name,image,width,height,spawnX,spawnY,doors} = ROOMS[id];
      const {depth,oddity} = this.state.entries[id];
      return {id,name,image,width,height,spawnX,spawnY,doors,depth,oddity,music:this.imported.get(id)?.music,musicOverride:this.state.entries[id].musicOverride,importNote:ROOMS[id].importNote,transfers:this.imported.get(id)?.transfers};
    });
    return {nodes,removed,revision:this.state.revision,sheets:Object.values(SHEETS)};
  }

  edit(revision:number, edit:WorldEdit) {
    if (revision !== this.state.revision) throw Error('Routes changed. Try again.');
    if (!edit || !this.base.has(edit.from)) throw Error('Select a room');
    if (this.removed(edit.from) && edit.kind!=='restore_map') throw Error('Restore this map first');
    const next = structuredClone(this.state);
    const entries = next.entries;
    const source = entries[edit.from];
    const room = ROOMS[edit.from];
    switch (edit.kind) {
      case 'remove_map':
      case 'restore_map':
        if (!this.imported.has(edit.from)) throw Error('Only imported maps can be removed');
        source.removed=edit.kind==='remove_map';
        break;
      case 'music': {
        if (edit.cue===null) { delete source.musicOverride; break; }
        if (edit.cue?.name==='(OFF)') { source.musicOverride={name:'(OFF)'}; break; }
        const original=musicLibrary(this.imported.values()).get(edit.cue?.url ?? '');
        if (!original) throw Error('Choose a track from the library');
        const {volume=100,pitch=100,pan=50,fade=0}=edit.cue;
        if (!integer(volume,100) || !integer(pan,100) || !integer(pitch,200) || pitch<10 || !integer(fade,60000))
          throw Error('Check the music playback settings');
        source.musicOverride={name:original.name,url:original.url,volume,pitch,pan,fade};
        break;
      }
      case 'level':
        if (!integer(edit.depth,999) || !integer(edit.oddity,100)) throw Error('Use depth 0–999 and absurdity 0–100');
        source.depth = edit.depth;
        source.oddity = edit.oddity;
        break;
      case 'remove':
        if (this.imported.has(edit.from) && room.doors.some(d=>d.id===edit.door && d.id.startsWith('transfer_'))) {
          (source.muted ??= []).push(edit.door);
          break;
        }
        if (!source.routes.some(d=>d.id===edit.door)) throw Error('Built-in exits are protected');
        source.routes = source.routes.filter(d=>d.id!==edit.door);
        break;
      case 'link': {
        const {x,y,tx,ty,to} = edit;
        if (this.removed(to) || !this.base.has(to) || ![x,y,tx,ty].every(Number.isInteger)) throw Error('Choose open floor at both ends');
        if (!this.open(room.id,x,y)) throw Error('Exit blocked. Move the exit to open floor or edit collision with M.');
        if (!this.open(to,tx,ty)) throw Error('Arrival blocked. Move the arrival to open floor or edit collision with M.');
        if (doorAtCell(room,x,y) || (room.spawnX===x && room.spawnY===y)) throw Error('Choose a free tile away from spawn');
        source.routes.push(this.door('custom',x,y,to,tx,ty));
        break;
      }
      case 'branch': {
        const children = [...this.imported.keys()].filter(id=>id!==edit.from && !this.removed(id))
          .sort((a,b)=>entries[a].depth-entries[b].depth || entries[a].oddity-entries[b].oddity || a.localeCompare(b));
        if (!children.length) throw Error('Import another room first');
        for (const entry of Object.values(entries)) {
          if (!entry.removed) entry.routes=entry.routes.filter(d=>this.removed(d.targetRoomId) || !d.id.startsWith('branch_'));
        }
        const tree = [edit.from,...children];
        for (let i=1;i<tree.length;i++) {
          const parent = tree[Math.floor((i-1)/2)], child = tree[i];
          entries[child].depth = Math.min(999,entries[parent].depth+1);
          entries[child].oddity = Math.min(100,entries[parent].oddity+10);
          this.autoDoor(parent,child,entries);
          this.autoDoor(child,parent,entries);
        }
        break;
      }
      default: throw Error('Unknown world edit');
    }
    next.revision++;
    writeFileSync(this.path+'.tmp',JSON.stringify(next,null,2));
    renameSync(this.path+'.tmp',this.path);
    this.state = next;
    this.apply();
  }

  private door(kind:string,x:number,y:number,to:string,tx:number,ty:number):Door {
    return {id:kind+'_'+randomUUID(),gridX:x,gridY:y,width:1,height:1,targetRoomId:to,targetGridX:tx,targetGridY:ty};
  }

  // Search from spawn, treating other exits as walls so each gate is reachable.
  private autoDoor(from:string,to:string,entries:Record<string,Entry>) {
    const room = ROOMS[from], target = ROOMS[to];
    const {spawnX:x,spawnY:y} = room;
    const existing = {...room,doors:[...this.base.get(from)!,...entries[from].routes]};
    const floor = [[x,y]], seen = new Set([y*room.width+x]);
    if (!this.open(from,x,y)) throw Error('Blocked entrance in '+room.name);
    for (const [cx,cy] of floor) {
      for (const [a,b] of [[cx-1,cy],[cx+1,cy],[cx,cy-1],[cx,cy+1]]) {
        const key = b*room.width+a;
        if (seen.has(key) || !this.open(from,a,b) || doorAtCell(existing,a,b)) continue;
        seen.add(key);
        floor.push([a,b]);
      }
    }
    if (floor.length<2) throw Error('No reachable door tile in '+room.name);
    const [a,b] = floor[floor.length-1];
    entries[from].routes.push(this.door('branch',a,b,to,target.spawnX,target.spawnY));
  }
}
