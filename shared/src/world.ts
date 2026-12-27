import type { Direction, Door, MapSummary } from './types.js';
import { SOURCES } from './tileCatalog.js';

export interface Sheet { id:string; name:string; image:string; cells:number[] }
export const SHEETS: Record<string, Sheet> = {};
export function registerSheet(sheet: Sheet) {
  SHEETS[sheet.id] = sheet;
  for (const cell of sheet.cells) SOURCES[sheet.id+'_'+cell] = [sheet.id,cell%30,Math.floor(cell/30)];
}

/** A recorded destination is an editing hint. Only doors cause player movement. */
export type Transfer = {
  evaluation?: 'default'|'inactive'|'unknown';
  directions?: Direction[];
  id:number; x:number; y:number; target:number; tx:number; ty:number; trigger:number; direct:boolean;
};
export type MusicCue = {
  name:string; url?:string; missing?:boolean;
  volume?:number; pitch?:number; pan?:number; fade?:number;
};
export type MusicChange = {cue?:MusicCue;before?:MusicCue;fadeOut?:number};
export type RoomMusic = {
  mode:'map'|'parent'|'event'|'startup'|'unknown';
  cue?:MusicCue; routes:Record<string,MusicChange>;
};
export const builtInMusic:MusicCue[]=['bgm_007','bgm_002','lower_room'].map(name=>({name,url:'/audio/'+name+'.mp3'}));
export function musicLibrary(rooms:Iterable<{music?:RoomMusic}>) {
  const songs=new Map(builtInMusic.map(c=>[c.url!,c]));
  for (const {music} of rooms) if (music) {
    for (const cue of [music.cue,...Object.values(music.routes).flatMap(r=>[r.before,r.cue])])
      if (cue?.url && !songs.has(cue.url)) songs.set(cue.url,cue);
  }
  return songs;
}
export type WorldNode = MapSummary & {
  music?:RoomMusic; musicOverride?:MusicCue;
  transfers?:Transfer[];
  spawnX:number; spawnY:number; depth:number; oddity:number; doors:Door[];
};
export interface NetworkPlan {
  start:number; depth:number; transfers:number;
  maps:{id:number; level:number; name?:string; existing?:boolean; targets:number[]; error?:string}[];
}
export type World = { removed?:MapSummary[]; nodes:WorldNode[]; sheets:Sheet[]; revision:number };
export type WorldEdit =
  | { kind:'remove_map'|'restore_map'; from:string }
  | { kind:'music'; from:string; cue:MusicCue|null }
  | { kind:'level'; from:string; depth:number; oddity:number }
  | { kind:'link'; from:string; to:string; x:number; y:number; tx:number; ty:number }
  | { kind:'remove'; from:string; door:string }
  | { kind:'branch'; from:string };
