import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {WebSocketServer} from 'ws';
import {DatabaseSync} from 'node:sqlite';
import {isIPv4} from 'node:net';
import sharp from 'sharp';
import {sheetPixels} from '../tools/map-layers.mjs';
import {inject} from './objects.mjs';
import {makeFurniture,furniture} from './furniture.mjs';
import {multiplayer} from './multiplayer.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const root=path.resolve(process.env.FIMIKKI_MAP_SOURCE || '../ゆめ2っきver0.129d/ゆめ2っきver0.129d/ゆめ2っき');
const online=process.argv.includes('--online');
const address=online&&process.env.EASY_HOST||'127.0.0.1';
if(!isIPv4(address)||address==='0.0.0.0')throw Error('EASY_HOST must name a specific local IPv4 address');
const port=Number(process.env.EASY_PORT||(online?5187:5186)), host=address+':'+port;
const rooms=JSON.parse(fs.readFileSync('../client/public/imports/catalog.json'));
const db=new DatabaseSync(online?':memory:':'lab.sqlite');
db.exec('CREATE TABLE IF NOT EXISTS items (map INTEGER,x INTEGER,y INTEGER,kind TEXT,PRIMARY KEY(map,x,y))');
const list=map=>db.prepare('SELECT * FROM items WHERE map=? ORDER BY y,x').all(map);
const paths=new Map(),cache={};
for(const dir of ['','Battle','CharSet','ChipSet','FaceSet','Gameover','Music','Panorama','Picture','Sound','System','Title']){
  const entries=dir?(cache[dir.toLowerCase()]={_dirname:dir}):cache;
  for(const file of fs.readdirSync(path.join(root,dir))){
    if(dir?!/\.(png|xyz|bmp|wav|mp3|ogg|mid|midi|wma|flac)$/i.test(file):! /^(Map\d+\.lmu|RPG_RT\.(ini|ldb|lmt))$/i.test(file))continue;
    const rel=path.posix.join(dir,file);
    entries[(dir?path.parse(file).name:file).normalize('NFC').toLowerCase()]=file;
    paths.set(rel,path.join(root,rel));
  }
}
// EasyRPG cache v2 keeps .ini and .po extensions even in subdirectories.
cache.language={_dirname:'language'};
for(const lang of ['default','en']){
  const entries=cache.language[lang]={_dirname:lang};
  for(const file of fs.readdirSync('language/'+lang)){
    if(!/^(meta\.ini|[\w.]+\.po)$/i.test(file))continue;
    const rel='language/'+lang+'/'+file;
    entries[file.toLowerCase()]=file;
    paths.set(rel,path.resolve(rel));
  }
}
const frames={};
for(const [id,name,top] of [['chair','doctor_\u90e8\u5c4b\u6905\u5b50',32],['npc','noraneko',64]]){
 const {data,info}=await sheetPixels(path.join(root,'CharSet',name+'.png'));
 frames[id]=await sharp(data,{raw:info}).extract({left:24,top,width:24,height:32}).png().toBuffer();
}
const furnitureFiles=online?await makeFurniture(paths,cache):null;
const net=online?multiplayer({root,paths,rooms,cache,dbFile:process.env.EASY_DB||'shared.sqlite'}):null;
// This project references an optional RTP window skin. Use its own system art when absent.
if(online&&!cache.system['システム']&&cache.system.system0)cache.system['システム']=cache.system.system0;
const manifest=JSON.stringify({metadata:{version:2,date:new Date().toISOString()},cache});
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.wasm':'application/wasm','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
  if(req.headers.host!==host){res.writeHead(403).end();return}
  try{
    const url=decodeURIComponent(new URL(req.url,'http://'+host).pathname).slice(1);
    const rel=url.replace(/^games\/(?:(?:lab|guest)\/)?/,'');
    res.setHeader('Content-Type',types[path.extname(url)]||'application/octet-stream');
    res.setHeader('Cache-Control','no-store');
    if(online){
      if(!url||url==='index.html'){
        res.setHeader('Content-Type',types['.html']);
        return res.end(fs.readFileSync('online.html'));
      }
      if(url==='play.html')return res.writeHead(302,{Location:'/'}).end();
      if(furnitureFiles.has(rel))return res.end(furnitureFiles.get(rel));
      if(url==='furniture.json')return res.end(JSON.stringify(furniture));
      const thumb=/^atlas\/(\d+)\.webp$/.exec(url);
      if(thumb){
        const src=rooms[+thumb[1]]?.image;
        if(!src)return res.writeHead(404).end();
        res.setHeader('Content-Type','image/webp');
        res.setHeader('Cache-Control','private, max-age=86400');
        sharp('../client/public'+src).resize(256,160,{fit:'contain',background:'#111521'}).webp().toBuffer().then(b=>res.end(b)).catch(()=>res.writeHead(404).end());
        return;
      }
      if(url==='runtime.html')return res.end(fs.readFileSync(url));
      if(['companions.js','atlas.js','lighting.js','decorate.js','together.js','online.js','online.css','easy.js','easy.wasm'].includes(url)){
        if(url==='online.css')res.setHeader('Content-Type','text/css');
        if(!fs.existsSync(url))return res.writeHead(503).end('Build pending');
        return fs.createReadStream(url).pipe(res);
      }
      if(rel==='RPG_RT.lmt')return res.end(net.world.tree);
      const m=/^Map(\d+)\.lmu$/i.exec(rel);
      if(m&&net.world.ids.includes(+m[1]))return res.end(net.world.room);
      const sheet=/^tiles\/(\d+)\.png$/.exec(url);
      if(sheet){
        const name=net.details(+sheet[1])?.chip;
        const asset=cache.chipset[name?.toLowerCase()];
        const file=paths.get('ChipSet/'+asset);
        if(!file)return res.writeHead(404).end();
        sheetPixels(file).then(({data,info})=>sharp(data,{raw:info}).png().toBuffer())
          .then(b=>res.end(b)).catch(()=>res.writeHead(422).end());
        return;
      }
    }
    if(!url||url==='index.html'){res.setHeader('Content-Type',types['.html']);return res.end(fs.readFileSync('lab.html'))}
    if(url==='play.html'){
      const request=new URL(req.url,'http://'+host);
      if(!request.searchParams.has('language')){
        // Keep %20 in --start-position. URLSearchParams would rewrite it as +.
        return res.writeHead(302,{Location:'/play.html'+(request.search?request.search+'&':'?')+'language=en'}).end();
      }
      return res.end(fs.readFileSync('player-js/index.html','utf8').replace('EasyRPG Player</title>','Easy FiMikki</title>'));
    }
    if(rel==='index.json')return res.end(manifest);
    if(url==='chair.png'||url==='npc.png')return res.end(frames[url.slice(0,-4)]);
    const preview=/^preview\/(2|5|10|20)\.png$/.exec(url);
    const file=preview?'../client/public'+rooms[preview[1]].image:['index.js','index.wasm'].includes(url)?'player-js/'+url:paths.get(rel);
    if(!file){console.log('Missing',url.slice(0,120));return res.writeHead(404).end()}
    const m=/^Map(\d+)\.lmu$/i.exec(rel);
    if(m&&!online){const items=list(+m[1]);console.log(rel,items.length);if(items.length)return res.end(inject(fs.readFileSync(file),items))}
    fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  }catch(e){console.error(e.message);res.writeHead(400).end()}
});
if(online)net.attach(server,host);
else {
const sockets=new WebSocketServer({server,maxPayload:1024,verifyClient:({origin})=>origin==='http://'+host});
function broadcast(map){
  const {width,height,spawnX,spawnY}=rooms[map];
  const peers=[...sockets.clients].filter(c=>c.map===map&&c.readyState===1);
  const msg=JSON.stringify({map,width,height,spawnX,spawnY,peers:peers.length,items:list(map)});
  for(const c of peers)c.send(msg);
}
sockets.on('connection',c=>{
  c.on('close',()=>{if(c.map)broadcast(c.map)});
  c.on('message',raw=>{
    let msg;try{msg=JSON.parse(raw)}catch{return}
    if(![2,5,10,20].includes(msg?.map))return;
    const {map,x,y,kind}=msg;
    if(kind==='join'){const old=c.map;c.map=map;if(old&&old!==map)broadcast(old);return broadcast(map)}
    const {width,height}=rooms[map];
    if(c.map!==map||![x,y].every(Number.isInteger)||x<0||y<0||x>=width||y>=height)return;
    if(kind==='erase')db.prepare('DELETE FROM items WHERE map=? AND x=? AND y=?').run(map,x,y);
    else if(['chair','npc'].includes(kind)&&list(map).length<64)db.prepare('INSERT OR REPLACE INTO items VALUES(?,?,?,?)').run(map,x,y,kind);
    broadcast(map);
  });
});
}
server.listen(port,address,()=>console.log('Easy FiMikki http://'+host,paths.size,'files'));
