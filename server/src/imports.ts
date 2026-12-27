import { existsSync, readFileSync } from 'node:fs';
import { ROOMS, registerSheet, type RoomMusic, type Sheet, type Transfer, type RoomDef } from '@fimikki/shared';

export type ImportedRoom = Omit<RoomDef,'collision'> & { music?:RoomMusic; transfers?:Transfer[]; importDepth?:number };

// Load the local converter output before applying saved room edits.
export function loadImports(refresh = false) {
  const catalog = new URL('../../client/public/imports/catalog.json', import.meta.url);
  const maps = new Map<string, ImportedRoom>();
  if (!existsSync(catalog)) return maps;
  const entries: Record<string, RoomDef & {music?:RoomMusic; sheet?:Sheet; links?:Transfer[]; importDepth?:number}> = JSON.parse(readFileSync(catalog, 'utf8'));
  for (const [key, entry] of Object.entries(entries)) {
    const {id,name,image,width,height,spawnX,spawnY,doors,collision} = entry;
    if (!/^lmu_\d+$/.test(id) || id !== 'lmu_'+key || (!refresh && ROOMS[id]) ||
        !image || !/^\/imports\/Map\d+-[a-f0-9]+\.png$/.test(image) ||
        !existsSync(new URL(image.slice('/imports/'.length), catalog)) ||
        typeof name !== 'string' || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width*height > 1000000 || !Array.isArray(doors) ||
        (entry.chunkSize !== undefined && entry.chunkSize !== 1024) ||
        collision.length !== height || collision.some(row => row.length !== width || row.some(cell => cell !== 0 && cell !== 1)) ||
        collision[spawnY]?.[spawnX] !== 0) throw Error('Invalid imported map '+key);
    for (const url of [entry.layers?.ground,entry.layers?.front,entry.layers?.eventAtlas]) {
      if (url && (!/^\/imports\/(Map\d+[gf]|events)-[a-f0-9]+\.png$/.test(url) ||
          !existsSync(new URL(url.slice('/imports/'.length),catalog)))) throw Error('Invalid map layer '+key);
    }
    const def = {id,name,image,width,height,spawnX,spawnY,doors,
      layers:entry.layers,passages:entry.passages,eventTiles:entry.eventTiles,
      chunkSize:entry.chunkSize,importNote:entry.importNote};
    if (entry.sheet) registerSheet(entry.sheet);
    maps.set(id,{...def, music:entry.music, transfers:entry.links ?? [],importDepth:entry.importDepth});
    if (refresh && ROOMS[id]) continue;
    ROOMS[id] = {...def,collision};
  }
  return maps;
}
