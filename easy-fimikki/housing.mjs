// Home links are structural. Editor undo and delete must never strand a house.
export function housing({book,labels,items,details,coords,occupied}){
 const {run,query,transaction}=book;
 run('CREATE TABLE IF NOT EXISTS houses(home INTEGER PRIMARY KEY, exterior INTEGER, x INTEGER, y INTEGER, tx INTEGER, ty INTEGER)');
 const address=home=>query('SELECT * FROM houses WHERE home=?',home??0)[0];
 const door=(map,x,y,target,tx,ty,house)=>{
   const body=JSON.stringify({kind:'portal',sprite:'doors',index:0,direction:0,target,tx,ty,house});
   run("INSERT INTO edits(map,x,y,slot,body) VALUES(?,?,?,'event',?) ON CONFLICT(map,x,y,slot) DO UPDATE SET body=excluded.body",map,x,y,body);
 };
 // Adopt earlier paired home portals only when their original roles match.
 transaction(()=>{
   for(const {home} of query('SELECT home FROM walkers WHERE home IS NOT NULL AND home NOT IN (SELECT home FROM houses)')){
     const exit=items(home).find(o=>o.kind==='portal'&&o.x===10&&o.y===12);
     if(!exit)continue;
     const entry=items(exit.target).find(o=>o.kind==='portal'&&o.target===home&&o.tx===10&&o.ty===7);
     if(!entry)continue;
     run('INSERT INTO houses VALUES(?,?,?,?,?,?)',home,exit.target,entry.x,entry.y,exit.tx,exit.ty);
     door(home,10,12,exit.target,exit.tx,exit.ty,home);
     door(exit.target,entry.x,entry.y,home,10,7,home);
   }
 });
 function link(c,home,name){
   if(!c.last||home===c.map)return 'Stand outside your house first.';
   const old=address(home),{x:tx,y:ty}=c.last,map=c.map;
   const rows=items(map);
   const free=name?null:[[0,1],[1,0],[0,-1],[-1,0]].find(([dx,dy])=>{
     const x=tx+dx,y=ty+dy;
     return coords(details(map),x,y)&&!occupied(map,x,y)&&!rows.some(o=>!o.tile&&o.x===x&&o.y===y);
   });
   if(!name&&!free)return 'Leave a free tile beside you for the entrance.';
   const x=free?tx+free[0]:null,y=free?ty+free[1]:null;
   const existing=items(home).find(o=>!o.tile&&o.x===10&&o.y===12);
   if(existing&&existing.house!==home&&existing.kind!=='portal')return 'Clear tile 10, 12 inside your home first.';
   transaction(()=>{
     if(name){
       run('INSERT INTO worlds VALUES(?,?)',home,name);
       run('UPDATE walkers SET home=? WHERE uid=?',home,c.uid);
     }
     if(old)run("DELETE FROM edits WHERE map=? AND x=? AND y=? AND slot='event' AND json_extract(body,'$.house')=?",old.exterior,old.x,old.y,home);
     run('INSERT OR REPLACE INTO houses VALUES(?,?,?,?,?,?)',home,map,x,y,tx,ty);
     door(home,10,12,map,tx,ty,home);
     if(free)door(map,x,y,home,10,7,home);
   });
   if(name)labels.set(home,name);
   c.home=home;
 }
 function hide(home){
   const old=address(home);
   if(old?.x==null)return;
   transaction(()=>{
     run("DELETE FROM edits WHERE map=? AND x=? AND y=? AND slot='event' AND json_extract(body,'$.house')=? AND json_extract(body,'$.target')=?",old.exterior,old.x,old.y,home,home);
     run('UPDATE houses SET x=NULL,y=NULL WHERE home=?',home);
   });
   return old.exterior;
 }
 return {address,link,hide};
}
