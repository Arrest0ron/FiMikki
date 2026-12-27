// Read only the LCF fields FiMikki understands. Never evaluate RPG event scripts.
import { existsSync, readFileSync } from 'node:fs';
import { canStep } from '@fimikki/shared';
import { evaluateDefaults, pageMatches } from './event-defaults.mjs';
import { join } from 'node:path';

class Reader {
  pos = 0;
  constructor(bytes) { this.bytes = bytes; }
  int() {
    let n = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.bytes[this.pos++];
      if (b === undefined) throw Error('Truncated LCF integer');
      n = n * 128 + (b & 127);
      if (b < 128) return n;
    }
    throw Error('Invalid LCF integer');
  }
  blob() {
    const n = this.int();
    const start = this.pos;
    this.pos += n;
    if (this.pos > this.bytes.length) throw Error('Truncated LCF field');
    return this.bytes.subarray(start, this.pos);
  }
  fields() {
    const fields = new Map();
    while (this.pos < this.bytes.length) {
      const key = this.int();
      if (!key) break;
      fields.set(key, this.blob());
    }
    return fields;
  }
  records() {
    const result = new Map();
    const count = this.int();
    if (count > 100000) throw Error('Invalid LCF record count');
    for (let i = 0; i < count; i++) result.set(this.int(), this.fields());
    return result;
  }
}

function file(path, header) {
  const reader = new Reader(readFileSync(path));
  if (reader.blob().toString() !== header) throw Error('Expected ' + header + ' in ' + path);
  return reader;
}
const num = (fields, id, fallback = 0) => fields.get(id)?.length ? new Reader(fields.get(id)).int() : fallback;
const records = bytes => bytes?.length ? new Reader(bytes).records() : new Map();

export function project(root, encoding = 'shift_jis') {
  const decoder = new TextDecoder(encoding);
  const names = new Map(), music=new Map();
  const tree=file(join(root,'RPG_RT.lmt'),'LcfMapTree');
  for (const [id, info] of tree.records()) {
    names.set(id, decoder.decode(info.get(1)));
    const track=new Reader(info.get(12) ?? Buffer.alloc(0)).fields();
    music.set(id,{parent:num(info,2),mode:num(info,11),name:decoder.decode(track.get(1)),
      fade:num(track,2),volume:num(track,3,100),pitch:num(track,4,100),pan:num(track,5,50)});
  }
  const database = file(join(root, 'RPG_RT.ldb'), 'LcfDataBase').fields();
  const chips = records(database.get(20));
  const system=new Reader(database.get(22) ?? Buffer.alloc(0)).fields();
  const actors=system.get(22);
  const party=actors && actors.length%2===0 ?
    new Set(Array.from({length:actors.length/2},(_,i)=>actors.readUInt16LE(i*2))) : undefined;
  // Map order and editor selection precede the starting positions.
  const count=tree.int();
  if (count>100000) throw Error('Invalid map order');
  for (let i=0;i<count;i++) tree.int();
  tree.int();
  const start=num(tree.fields(),1);
  // Some projects initialize an empty party on a dedicated startup map.
  if (start && party && !party.size) {
    const path=join(root,'Map'+String(start).padStart(4,'0')+'.lmu');
    if (existsSync(path)) for (const pages of programs(mapFields(path).fields).local.values()) {
      const page=pages.slice().reverse().find(p=>pageMatches(p)!==false);
      if (page?.trigger!==3 || !pageMatches(page)) continue;
      for (const {code,indent,args} of page.commands) {
        if (indent) continue;
        if ([10810,10830,12310].includes(code)) break;
        if (code===10330 && args[1]===0 && args[2]>0)
          args[0]===0 ? party.add(args[2]) : party.delete(args[2]);
      }
    }
  }
  const common=new Map();
  for (const [id,event] of records(database.get(25))) common.set(id,decodeCommands(event.get(22)));
  const cache=new Map();
  function empty(id) {
    if (!cache.has(id)) {
      try {
        const path=join(root,'Map'+String(id).padStart(4,'0')+'.lmu');
        cache.set(id,events(mapFields(path).fields).length===0);
      } catch { cache.set(id,false); }
    }
    return cache.get(id);
  }
  // Identify eventless handoff maps reused across database scripts.
  const staging=new Set();
  for (const commands of common.values()) {
    let later=false;
    for (let i=commands.length-1;i>=0;i--) {
      const {code,args}=commands[i];
      if (later && code===10810 && empty(args[0])) staging.add(args[0]);
      if (code===10810 || code===10830) later=true;
    }
  }
  return { names, chips, decoder, common, empty, staging, music, party };
}

export function mapFields(path) {
  const fields = file(path, 'LcfMapUnit').fields();
  const width = num(fields, 2, 20), height = num(fields, 3, 15);
  const chipset = num(fields, 1, 1);
  return { fields, width, height, chipset };
}

export function events(fields) {
  return [...records(fields.get(81))].map(([id, event]) => ({
    id, x: num(event, 2), y: num(event, 3), pages: [...records(event.get(5)).values()],
  }));
}

export function lowerIndex(tile) {
  if (tile >= 5000 && tile < 5144) return 18 + tile - 5000;
  if (tile >= 4000 && tile < 4600) return 6 + Math.floor((tile - 4000) / 50);
  if (tile >= 3000 && tile < 3150) return 3 + Math.floor((tile - 3000) / 50);
  if (tile < 3000) return Math.floor(tile / 1000);
  return -1;
}

function passages(chip, low, high) {
  const upper = chip.get(5)?.[high - 10000];
  let lower = chip.get(4)?.[lowerIndex(low)];
  if (upper === undefined || lower === undefined) return null;
  if (low >= 4000 && low < 4600 && (lower & 32)) {
    const shape = (low - 4000) % 50;
    if ([20,21,22,23,33,34,35,36,37,42,43,45,46].includes(shape)) lower = 15;
  }
  return (upper & 16 ? upper & lower : upper) & 15;
}

export function decodeCommands(data) {
  const instructions=[];
  if (!data) return instructions;
  const commands = new Reader(data);
  while (commands.pos < data.length) {
    const code = commands.int();
    if (!code) break;
    const indent = commands.int();
    const text=commands.blob();
    const count = commands.int();
    if (count > data.length - commands.pos) throw Error('Invalid event parameters');
    const args = [];
    for (let i = 0; i < count; i++) args.push(commands.int()|0);
    const command={code,indent,args};
    if (code===11510) command.text=text;
    instructions.push(command);
  }
  return instructions;
}

export function conditions(page) {
  const tests=new Reader(page.get(2) ?? Buffer.alloc(0)).fields();
  return {flags:num(tests,1),threshold:num(tests,5)|0,operator:num(tests,10,1)};
}

// Only the uppermost active page participates. Same-layer events occupy
// the cell. Below-player tile events can replace the underlying geometry.
export function eventGeometry(list,chip,width,height) {
  const walls=new Set(),tiles=new Map();
  for (const {id,x,y,pages} of list) {
    if (x>=width || y>=height) continue;
    const k=y*width+x;
    for (let i=pages.length-1;i>=0;i--) {
      const page=pages[i],match=pageMatches(conditions(page));
      if (match===false) continue;
      if (match===undefined) break;
      const layer=num(page,34),tile=num(page,22);
      if (layer===1) walls.add(k);
      if (layer===0 && !page.get(21)?.length && tile>0 && id>(tiles.get(k)?.id ?? -1))
        tiles.set(k,{id,tile});
      break;
    }
  }
  const masks=new Map();
  for (const [k,{tile}] of tiles) {
    const mask=chip.get(5)?.[tile];
    if (mask!==undefined && !(mask&16)) masks.set(k,mask&15);
  }
  for (const k of walls) masks.set(k,0);
  return masks;
}

export function programs(fields) {
  const local=new Map();
  const links = [];
  for (const { id, x, y, pages } of events(fields)) {
    const program=[];
    local.set(id,program);
    for (const page of pages) {
      const tests=conditions(page);
      const condition=tests.flags;
      const instructions=[];
      program.push({id,x,y,trigger:num(page,33),...tests,commands:instructions});
      const data = page.get(52);
      if (!data) continue;
      const trigger=num(page,33);
      for (const command of decodeCommands(data)) {
        instructions.push(command);
        const {code,args,indent}=command;
        if (code !== 10810 || args.length < 3) continue;
        const [target, tx, ty] = args;
        const direct = pages.length === 1 && !condition && !indent && trigger === 1;
        command.link={ id, x, y, target, tx, ty, trigger, direct };
        links.push(command.link);
      }
    }
  }
  return {local,links};
}

export function transfers(fields,db={}) {
  const {local,links}=programs(fields);
  for (const program of local.values()) {
    const derived=new Map();
    function resolve({target,tx,ty},{id,x,y,trigger}) {
      if (!(target>0 && tx>=0 && ty>=0)) return undefined;
      const key=[target,tx,ty].join(',');
      if (!derived.has(key)) derived.set(key,{id,x,y,trigger,target,tx,ty,direct:false});
      return derived.get(key);
    }
    evaluateDefaults(program,{local,party:db.party,common:db.common,empty:db.empty,staging:db.staging,resolve});
    for (const page of program) for (const {link} of page.commands) {
      if (link && db.staging?.has(link.target) && link.evaluation==='unknown') link.staging=true;
    }
    for (const link of derived.values()) if (link.evaluation==='default') links.push(link);
  }
  return links;
}

// Prefer a well-connected floor cell near the center of the largest open area.
export function chooseSpawn(grid,passages) {
  const h = grid.length, w = grid[0].length;
  const room={width:w,height:h,collision:grid,passages};
  const seen = new Set();
  let largest = [];
  const open = (x, y) => grid[y]?.[x] === 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!open(x, y) || seen.has(y * w + x)) continue;
    const queue = [[x, y]];
    seen.add(y * w + x);
    for (const [a, b] of queue) {
      for (const [u, v] of [[a+1,b], [a-1,b], [a,b+1], [a,b-1]]) {
        if (!open(u, v) || seen.has(v * w + u) || !canStep(room,a,b,u,v)) continue;
        seen.add(v * w + u);
        queue.push([u, v]);
      }
    }
    if (queue.length > largest.length) largest = queue;
  }
  const score = ([x, y]) => Math.abs(x - w/2) + Math.abs(y - h/2) +
    3 * [open(x-1,y),open(x+1,y),open(x,y-1),open(x,y+1)].filter(v => !v).length;
  return largest.reduce((best, cell) => !best || score(cell) < score(best) ? cell : best, null);
}

export function inspectMap(path, db) {
  const { fields, width, height, chipset } = mapFields(path);
  const low = fields.get(71), high = fields.get(72);
  if (!width || !height || width * height > 1000000 ||
      low?.length !== width * height * 2 || high?.length !== low.length)
    throw Error('Invalid tile dimensions');
  const chip = db.chips.get(chipset) ?? new Map();
  if (!chip.size && !fields.get(32)?.length) throw Error('Unknown chipset ' + chipset + ' and no panorama');
  let partial = 0, unknown = 0, openCount=0;
  const edges={},eventTiles={};
  const collision = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      const k = (y * width + x) * 2;
      const mask = passages(chip, low.readUInt16LE(k), high.readUInt16LE(k));
      if (mask === null) unknown++;
      if (mask) openCount++;
      if (mask && mask!==15) edges[y*width+x]=mask;
      return mask ? 0 : 1;
    }));
  // Panorama-only maps have no usable floor. Keep their previous fallback,
  // then apply known event objects on top of it.
  if (!openCount) for (const row of collision) row.fill(0);
  for (const [k,mask] of eventGeometry(events(fields),chip,width,height)) {
    const y=Math.floor(k/width),x=k%width;
    eventTiles[k]=collision[y][x];
    collision[y][x]=mask ? 0 : 1;
    delete edges[k];
    if (mask && mask!==15) edges[k]=mask;
  }
  partial=Object.keys(edges).length;
  const links = transfers(fields,db);
  return { width, height, chipset: db.decoder.decode(chip.get(2)),
    panorama: db.decoder.decode(fields.get(32)), partial, unknown,
    collision, passages:edges,eventTiles,openFloor:!openCount, spawn: chooseSpawn(collision,edges), links };
}

export function connectRooms(rooms) {
  for (const room of Object.values(rooms)) {
    room.doors = [];
    const cells = new Map();
    const enabled = new Set(room.networkTargets ?? []);
    for (const link of room.links) {
      const key = link.x+','+link.y;
      if (!cells.has(key)) cells.set(key,[]);
      cells.get(key).push(link);
    }
    for (const candidates of cells.values()) {
      // Keep every recorded alternative in the editor. Only choose a default
      // when no other potentially active path competes for this cell.
      let links=candidates.filter(l=>l.evaluation!=='inactive');
      // An unresolved direction in this same event must not disable
      // a known one. Never discard a competing event on the same tile.
      const proven=links.filter(l=>l.evaluation==='default');
      if (proven.length && links.every(l=>l.id===proven[0].id)) links=proven;
      if (!links.length || links.some(l=>l.staging)) continue;
      const {id,x,y,target,tx,ty,direct} = links[0];
      const evaluated=links.every(l=>l.evaluation==='default');
      const directions=evaluated && links.every(l=>l.directions)
        ? [...new Set(links.flatMap(l=>l.directions))] : undefined;
      const dest = rooms[target];
      const original = candidates.length===1 && direct;
      if (candidates.length!==links.length && !evaluated) continue;
      // Keep one logical door per cell, with a landing for each proven
      // approach. Never choose between competing scripts or blocked arrivals.
      let landings;
      if (links.some(l=>l.tx!==tx || l.ty!==ty)) {
        if (!evaluated || !directions || links.some(l=>l.id!==id || l.trigger!==links[0].trigger)) continue;
        const variants=links.flatMap(l=>l.directions.map(d=>[d,[l.tx,l.ty]]));
        if (variants.length!==directions.length) continue;
        landings=Object.fromEntries(variants);
      }
      const unique = enabled.has(target) && links.every(l=>
        l.target===target && dest?.collision[l.ty]?.[l.tx]===0 && [0,1,2].includes(l.trigger));
      const cell=room.collision[y]?.[x];
      if ((!original && !unique) || cell===undefined || dest?.collision[ty]?.[tx] !== 0) continue;
      // Wall-mounted events can be used from adjacent floor without carving a new path.
      const adjacent=[[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>room.collision[y+dy]?.[x+dx]===0);
      if (cell!==0 && !(unique && adjacent)) continue;
      const action=links.some(l=>l.trigger===0);
      const interact=cell!==0 || action;
      room.doors.push({id:'transfer_'+id,gridX:x,gridY:y,width:1,height:1,interact,
        touch:!action, directions, landings, targetRoomId:dest.id,targetGridX:tx,targetGridY:ty});
    }
  }
}
