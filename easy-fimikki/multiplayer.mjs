import {housing} from './housing.mjs';
import {furniture} from './furniture.mjs';
import {ledger} from './ledger.mjs';
import {social} from './social.mjs';
import {interactions} from './interactions.mjs';
import {DatabaseSync} from 'node:sqlite';
import {WebSocketServer} from 'ws';
import {mapFields,project} from '../tools/lcf.mjs';
import {customWorlds} from './worlds.mjs';
import {randomUUID} from 'node:crypto';

export const skins={
 Original:null,Telephone:['syujinkou1',1],Tiny:['syujinkou1',5],Rainbow:['syujinkou1',6],Cat:['noraneko',0]
};
const sprites={
 ...Object.fromEntries(Object.entries(furniture).map(([k,v])=>[k,[v.sprite,v.index,0]])),
 light:['natl_char21_lamp',0,3],radio:['doctor_部屋ブラウン管',0,2],box:['yasakoten_objects1',0,1],
 fold:['doors',0,0],gate:['doors',0,0],note:['Stheven_Free_char_Notebook',1,2],nightmare:['natl_char21_lamp',1,1],
 remnant:['yasakoten_objects1',3,1],decoration:['yasakoten_objects1',3,0],chair:['doctor_部屋椅子',0,1],cat:['noraneko',0,2],portal:['doors',0,0],visitor:['syujinkou1',0,2]};
const valid=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const clean=(s,len)=>typeof s==='string'?s.replace(/[\x00-\x1f\\]/g,'').trim().slice(0,len):'';
export function multiplayer({root,paths,rooms,cache,dbFile='shared.sqlite'}){
 const db=new DatabaseSync(dbFile);
 db.exec(`CREATE TABLE IF NOT EXISTS profiles(token TEXT PRIMARY KEY,name TEXT,skin TEXT);
 CREATE TABLE IF NOT EXISTS worlds(id INTEGER PRIMARY KEY,name TEXT);
 CREATE TABLE IF NOT EXISTS edits(id INTEGER PRIMARY KEY AUTOINCREMENT,map INTEGER,x INTEGER,y INTEGER,slot TEXT,body TEXT,UNIQUE(map,x,y,slot));`);
 const book=ledger(db,dbFile);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
 const world=customWorlds(root,cache);
 const data=project(root), maps=new Map(), custom=new Map(), charset=new Map();
 for(const path of paths.keys()){
   const m=/^Map(\d+)\.lmu$/i.exec(path);
   if(m)maps.set(+m[1],path);
   if(path.startsWith('CharSet/')){
     const name=path.slice(8).replace(/\.[^.]+$/,'');charset.set(name.toLowerCase(),name);
   }
 }
 const labels=new Map(db.prepare('SELECT * FROM worlds').all().map(row=>[row.id,row.name]));
 const details=id=>{
   if(labels.has(id))return {...details(2),id,width:20,height:15,spawnX:10,spawnY:7};
   if(!maps.has(id))return;
   if(!custom.has(id)){
     const {width,height,chipset}=mapFields(paths.get(maps.get(id)));
     const chip=data.decoder.decode(data.chips.get(chipset)?.get(2));
     custom.set(id,{id,width,height,chip,spawnX:rooms[id]?.spawnX??Math.floor(width/2),spawnY:rooms[id]?.spawnY??Math.floor(height/2)});
   }
   return custom.get(id);
 };
 const coords=(room,x,y)=>room&&valid(x,0,room.width-1)&&valid(y,0,room.height-1);
 const items=map=>db.prepare('SELECT id,x,y,body FROM edits WHERE map=? ORDER BY id').all(map).map(({body,...row})=>({...row,...JSON.parse(body)}));
 const graph=()=>({
   type:'graph',nodes:[...Object.entries(rooms).map(([id,r])=>({id:+id,name:r.name,links:[...new Set(r.doors.map(d=>+d.targetRoomId.slice(4)).filter(d=>rooms[d]))]})),
   ...[...labels].map(([id,name])=>({id,name,links:[],custom:true}))],
   portals:db.prepare("SELECT map,body FROM edits WHERE slot='event'").all().flatMap(({map,body})=>{const p=JSON.parse(body);return ['portal','gate','fold'].includes(p.kind)?[[map,p.target]]:[]})
 });
 function edit(m){
   if(!coords(details(m.map),m.x,m.y))return false;
   const {map,x,y,kind}=m;
   const slot=['lower','upper'].includes(kind)?kind:'event';
   if(slot==='event'&&(kind!=='erase'||m.slot==='event')){
     const prior=items(map).find(o=>!o.tile&&o.x===x&&o.y===y);
     if(prior?.house||prior&&m.emptyOnly||prior?.furniture&&kind!=='erase')return false;
     if(kind!=='erase'&&x===10&&y===7&&labels.has(map))return false;
   }
   if(kind==='erase'){
     if(!['lower','upper','event'].includes(m.slot))return false;
     db.prepare('DELETE FROM edits WHERE map=? AND x=? AND y=? AND slot=?').run(map,x,y,m.slot);
     return true;
   }
   const body={kind};
   if(slot==='event'){
     if(typeof kind!=='string'||!Object.hasOwn(sprites,kind))return false;
     [body.sprite,body.index,body.direction]=sprites[kind];
     if(Object.hasOwn(furniture,kind)){
       body.direction=m.flip?1:0;body.text=clean(m.text,36)||furniture[kind].label;
       body.furniture=true;
     }else if(['portal','gate','fold'].includes(kind)){
       if(!coords(details(m.target),m.tx,m.ty))return false;
       if(kind==='fold')body.text='A folded passage.';
       if(kind==='gate')body.text='Two walkers must stand beside this door.';
       Object.assign(body,{target:m.target,tx:m.tx,ty:m.ty});
     }else {
       if(kind==='remnant')body.created=Date.now();
       if(kind==='visitor'&&Object.hasOwn(skins,m.look)&&skins[m.look])[body.sprite,body.index]=skins[m.look];
       body.text=clean(m.text,36)||({cat:'Meow!',visitor:'Hello!',chair:'A chair.'})[kind]||kind;
       if(['visitor','cat'].includes(kind)&&['lamp','party','changed'].includes(m.condition)){
         body.condition=m.condition;body.otherwise=clean(m.otherwise,36)||'Come back later.';
       }
       if((kind==='visitor'||kind==='cat')&&typeof m.effect==='string'&&Object.hasOwn(skins,m.effect)){
         const [sheet,index]=skins[m.effect]||['syujinkou1',0];
         body.effect={sheet,index};
       }
     }
   }else{
     const base=kind==='lower'?5000:10000;
     if(!valid(m.tile,base,base+143))return false;
     body.tile=m.tile;
   }
   db.prepare(`INSERT INTO edits(map,x,y,slot,body) VALUES(?,?,?,?,?)
     ON CONFLICT(map,x,y,slot) DO UPDATE SET body=excluded.body`).run(map,x,y,slot,JSON.stringify(body));
   return true;
 }
 function attach(server,host){
   const wss=new WebSocketServer({server,maxPayload:4096,verifyClient:({origin})=>origin==='http://'+host});
   let serial=0;
   const byMap=new Map();
   const send=(c,m)=>{if(m.type==='travel')c.direct=!m.passage;if(c.bufferedAmount>1048576)c.terminate();else if(c.readyState===1)c.send(JSON.stringify(m))};
   const cast=(map,m,skip)=>{for(const c of (map===null?wss.clients:byMap.get(map)||[]))if(c.token&&c!==skip&&(map===null||c.map===map))send(c,m)};
   const society=social({clients:wss.clients,send,book,clean});
   const play=interactions({items,cast,send,details,clients:wss.clients});
   const occupied=(map,x,y)=>[...(byMap.get(map)||[])].some(p=>p.last?.x===x&&p.last.y===y)||
     Object.values(play.current(map).moves).some(o=>o.x===x&&o.y===y);
   const homes=housing({book,labels,items,details,coords,occupied});
   function publish(map){
     play.reconcile(map);
     cast(map,{type:'edits',map,items:items(map),history:book.history(map)});
   }
   const beat=setInterval(()=>{
     for(const c of wss.clients){
       if(c.stale||!c.token)c.terminate();
       else {c.stale=true;c.ping()}
     }
   },30000);
   beat.unref();wss.on('close',()=>clearInterval(beat));
   function leave(c){
     if(c.map){
       book.save(c);play.stand(c);
       if(c.path?.length>2)book.run('INSERT OR REPLACE INTO echoes VALUES(?,?)',c.map,JSON.stringify(c.path));
       byMap.get(c.map)?.delete(c);
       if(!byMap.get(c.map)?.size)byMap.delete(c.map);
       c.origin=c.map;
     }
     c.path=[];c.sent=null;
     if(c.map)cast(c.map,{type:'gone',id:c.id},c);
     c.map=0;c.last=null;
   }
   function state(c){
     const skin=skins[c.skin],s=c.last;
     const useSkin=skin && s.sprite.toLowerCase()==='syujinkou1'&&s.index===0;
     return {type:'peer',id:c.id,name:c.name,...s,...(useSkin?{sprite:skin[0],index:skin[1]}:{})};
   }
   function join(c,map){
     leave(c);c.map=map;
     if(!map){c.origin=null;society.refresh();return}
     if(!byMap.has(map))byMap.set(map,new Set());
     byMap.get(map).add(c);
     book.arrive(c);
     if(c.direct)c.origin=null;
     c.direct=false;
     const sleepers=book.query('SELECT w.uid,p.name,w.position FROM walkers w JOIN profiles p ON p.rowid=w.uid WHERE w.home=?',map).map(w=>({uid:w.uid,name:w.name}));
     send(c,{type:'room',sleepers,...details(map),items:items(map),history:book.history(map),
       echo:JSON.parse(book.query('SELECT path FROM echoes WHERE map=?',map)[0]?.path||'[]')});
     send(c,{type:'session',map,...play.current(map)});
     send(c,{...book.journal(c),address:homes.address(c.home)});society.refresh();society.discover(c);
     for(const other of wss.clients)if(other!==c&&other.map===map&&other.last)send(c,state(other));
   }
   function handle(c,m){
     if(m?.type==='hello'&&!c.token){
       let profile=typeof m.token==='string'&&db.prepare('SELECT * FROM profiles WHERE token=?').get(m.token);
       if(!profile){
         profile={token:randomUUID(),name:'Walker '+c.id,skin:'Original'};
         db.prepare('INSERT INTO profiles VALUES(?,?,?)').run(profile.token,profile.name,profile.skin);
       }
       Object.assign(c,profile);book.load(c);c.delta=m.delta===true;
       send(c,{type:'welcome',...profile,id:c.id,skins,uid:c.uid,previous:c.previous});send(c,graph());return;
     }
     if(!c.token||!m)return;
     if(society.request(c,m))return;
     if(m.type==='profile'){
       const name=clean(m.name,20);
       if(!name||!Object.hasOwn(skins,m.skin)||typeof m.skin!=='string')return;
       c.name=name;c.skin=m.skin;
       db.prepare('UPDATE profiles SET name=?,skin=? WHERE token=?').run(name,c.skin,c.token);
       send(c,{type:'profile',name,skin:c.skin});
       society.refresh();c.sent=null;if(c.last)cast(c.map,state(c),c);
     }
     if(m.type==='join'&&(m.map===0||details(m.map))){
       // The quick-start runtime loads 0002 while restoring a different room.
       // Do not turn that loading step into a visit or an invented crossing.
       if(m.resume&&!c.map&&m.map===2&&c.previous&&c.previous.map!==2&&coords(details(c.previous.map),c.previous.x,c.previous.y)){
         send(c,{type:'travel',...c.previous});c.previous=null;return;
       }
       join(c,m.map);
     }
     if(m.type==='create'&&c.map&&!m.home){
       const name=clean(m.name,32),id=world.ids.find(n=>!labels.has(n));
       if(!id||!name)return send(c,{type:'notice',text:'Enter a room name or check available room slots.'});
       db.prepare('INSERT INTO worlds VALUES(?,?)').run(id,name);labels.set(id,name);
       cast(null,graph());send(c,{type:'travel',map:id,x:10,y:7});return;
     }
     if((m.type==='create'&&m.home||m.type==='relocate')&&c.map===m.map&&c.map){
       const current=book.query('SELECT home FROM walkers WHERE uid=?',c.uid)[0].home;
       const id=current||world.ids.find(n=>!labels.has(n));
       if(!id||!current&&m.type==='relocate')return send(c,{type:'notice',text:'No available house.'});
       if(!current||m.type==='relocate'){
         const previous=homes.address(id);
         const error=homes.link(c,id,current?null:clean(m.name,32)||c.name+"'s house");
         if(error)return send(c,{type:'notice',text:error});
         for(const map of new Set([previous?.exterior,c.map,id]))if(map)publish(map);
         for(const p of wss.clients)if(p.uid===c.uid){
           p.home=id;send(p,{...book.journal(p),address:homes.address(id)});
         }
         cast(null,graph());
       }
       if(m.type==='create')send(c,{type:'travel',map:id,x:10,y:7});
       else send(c,{type:'notice',text:'Entrance moved. The return door now leads here.'});
       return;
     }
     if(!c.map||m.map!==c.map)return;
     if(m.type==='action'&&c.last&&valid(m.action,1,9999)){
       cast(c.map,{type:'action',id:c.id,action:m.action},c);return;
     }
     if(m.type==='remember'&&c.last&&!c.last.hidden&&!c.last.jump&&m.x===c.last.x&&m.y===c.last.y){
       book.run('UPDATE places SET x=?,y=? WHERE uid=? AND map=?',m.x,m.y,c.uid,c.map);return;
     }
     if(m.type==='rename'&&valid(m.target,1,9999)){
       book.run('UPDATE places SET label=? WHERE uid=? AND map=?',clean(m.label,36),c.uid,m.target);
       send(c,book.journal(c));return;
     }
     if(m.type==='hideEntrance'&&c.home){
       const exterior=homes.hide(c.home);
       if(exterior){
         publish(exterior);cast(null,graph());
         for(const p of wss.clients)if(p.uid===c.uid)send(p,{...book.journal(p),address:homes.address(c.home)});
       }
       return;
     }
     if(m.type==='bookmark'){
       book.run('UPDATE visits SET star=1-star WHERE map=? AND uid=?',valid(m.target,1,9999)?m.target:c.map,c.uid);send(c,book.journal(c));return;
     }
     if(m.type==='use'){play.use(c,m);return}
     if(m.type==='travel'){
       const dest=details(m.target);if(!dest)return send(c,{type:'notice',text:'Unknown map.'});
       const x=m.tx??dest.spawnX,y=m.ty??dest.spawnY;
       if(coords(dest,x,y)){c.direct=true;send(c,{type:'travel',map:m.target,x,y})}
       else send(c,{type:'notice',text:'Destination outside map.'});
     }
     if(m.type==='move'){
       if(labels.has(c.map)&&m.x===10&&m.y===7||!valid(m.id,1,2147483647)||!coords(details(c.map),m.x,m.y)||occupied(c.map,m.x,m.y)||
         !book.transaction(()=>book.move(c,m)))return send(c,{type:'notice',text:'That object changed or the destination is occupied.'});
       delete play.current(c.map).moves[m.id];publish(c.map);return;
     }
     if(['edit','undo','redo'].includes(m.type)){
       if(m.type==='edit'&&Object.hasOwn(furniture,m.kind)&&occupied(c.map,m.x,m.y))return send(c,{type:'notice',text:'Tile occupied.'});
       if(!book.transaction(()=>m.type==='edit'?book.record(c,m,edit):book.revert(c,m.type==='undo')))return send(c,{type:'notice',text:'Invalid edit, empty history or another walker changed this cell.'});
       publish(c.map);
       if(m.type!=='edit'||m.kind==='portal'||m.slot==='event'||Object.hasOwn(sprites,m.kind))cast(null,graph());
     }
     
     if(m.type==='pose'){
       const {x,y,face,speed,index,hidden,alpha,jump,pose,flash}=m;
       if(!coords(details(c.map),x,y)||!valid(face,0,3)||!valid(speed,1,6)||!valid(index,0,7)||!valid(alpha,0,7)||!valid(pose,0,3))return;
       const sprite=charset.get(String(m.sprite).toLowerCase())||'syujinkou1';
       const moved=!c.last||x!==c.last.x||y!==c.last.y;
       if(moved)play.stand(c);
       c.last={animation:valid(m.animation,0,5)?m.animation:0,afk:!!m.afk,sleep:!!m.sleep,x,y,face,speed,index,hidden:!!hidden||!m.sprite,alpha,jump:!!jump,pose,sprite};
       if(moved){
         if(c.path.length===0)for(const follower of wss.clients)if(follower.follow===c.id&&follower.map&&follower.map!==c.map)send(follower,{type:'travel',map:c.map,x,y});
         book.save(c);c.path.push({x,y,face,sprite,index});
         if(c.path.length>96)c.path.shift();
       }
       const packet=state(c);
       if(Array.isArray(flash)&&flash.length===5&&flash.every(v=>valid(v,0,1000)))packet.flash=flash;
       const patch={type:'delta',id:c.id};
       for(const key of Object.keys(packet))if(key!=='type'&&packet[key]!==c.sent?.[key])patch[key]=packet[key];
       for(const other of byMap.get(c.map))if(other!==c){
         if(!other.delta||!c.sent)send(other,packet);
         else if(Object.keys(patch).length>2)send(other,patch);
       }
       c.sent=packet;delete c.sent.flash;
     }
   }
   wss.on('connection',c=>{
     c.id=++serial;c.map=0;
     c.on('error',()=>c.terminate());
     c.on('pong',()=>c.stale=false);
     c.on('close',()=>{if(!closed){leave(c);society.refresh()}});
     let budget=180,start=Date.now();
     c.on('message',raw=>{
       if(Date.now()-start>=1000){budget=180;start=Date.now()}
       try{const msg=JSON.parse(raw);budget-=msg?.type==='pose'?1:8;if(budget<0)return c.close(1008,'Rate limit');handle(c,msg)}catch(e){console.error('Session',c.id,e.message);send(c,{type:'notice',text:'Request failed.'})}
     });
   });
   return wss;
 }
 let closed=false;
 return {attach,world,details,items,close:()=>{closed=true;book.close();db.close()}};
}
