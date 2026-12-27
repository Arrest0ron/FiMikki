import fs from 'node:fs';
import path from 'node:path';

// Public profile row numbers are stable while profile rows are retained.
// Browser credentials never enter any public records.
export function ledger(db,file){
 const query=(sql,...args)=>db.prepare(sql).all(...args);
 const run=(sql,...args)=>db.prepare(sql).run(...args);
 function backup(){
   if(file===':memory:')return;
   const dest=file+'.'+new Date().toISOString().slice(0,10)+'.bak';
   if(fs.existsSync(dest))return;
   run('VACUUM INTO ?',dest);
   const dir=path.dirname(file),prefix=path.basename(file)+'.';
   const copies=fs.readdirSync(dir).filter(name=>name.startsWith(prefix)&&/^\d{4}-\d{2}-\d{2}\.bak$/.test(name.slice(prefix.length))).sort();
   for(const name of copies.slice(0,-7))fs.unlinkSync(path.join(dir,name));
 }
 backup();
 const timer=setInterval(()=>{try{backup()}catch(e){console.error('Backup',e.message)}},3600000);
 timer.unref();
 db.exec(`
 CREATE TABLE IF NOT EXISTS walkers(uid INTEGER PRIMARY KEY,position TEXT,home INTEGER,party INTEGER);
 CREATE TABLE IF NOT EXISTS friends(uid INTEGER,friend INTEGER,PRIMARY KEY(uid,friend));
 CREATE TABLE IF NOT EXISTS visits(uid INTEGER,map INTEGER,star INTEGER DEFAULT 0,PRIMARY KEY(uid,map));
 CREATE TABLE IF NOT EXISTS places(uid INTEGER,map INTEGER,seen INTEGER,x INTEGER,y INTEGER,label TEXT,PRIMARY KEY(uid,map));
 INSERT OR IGNORE INTO places(uid,map) SELECT uid,map FROM visits;
 CREATE TABLE IF NOT EXISTS jumps(uid INTEGER,src INTEGER,dst INTEGER,PRIMARY KEY(uid,src,dst));
 CREATE TABLE IF NOT EXISTS routes(uid INTEGER,src INTEGER,dst INTEGER,PRIMARY KEY(uid,src,dst));
 CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY,uid INTEGER,map INTEGER,x INTEGER,y INTEGER,slot TEXT,prior TEXT,replacement TEXT,status INTEGER DEFAULT 1);
 CREATE INDEX IF NOT EXISTS history_map ON history(map,id);
 CREATE TABLE IF NOT EXISTS echoes(map INTEGER PRIMARY KEY,path TEXT);
 `);
 if(!query('PRAGMA table_info(history)').some(col=>col.name==='sourceX')){
   db.exec('ALTER TABLE history ADD COLUMN sourceX INTEGER; ALTER TABLE history ADD COLUMN sourceY INTEGER;');
 }
 function transaction(fn){
   db.exec('BEGIN IMMEDIATE');
   try{const result=fn();db.exec('COMMIT');return result}
   catch(e){db.exec('ROLLBACK');throw e}
 }
 function load(c){
   c.uid=query('SELECT rowid AS uid FROM profiles WHERE token=?',c.token)[0].uid;
   run('INSERT OR IGNORE INTO walkers(uid) VALUES(?)',c.uid);
   const w=query('SELECT * FROM walkers WHERE uid=?',c.uid)[0];
   c.party=w.party;c.home=w.home;c.previous=JSON.parse(w.position);
 }
 function save(c){
   if(!c.last)return;
   const {x,y}=c.last;
   run('UPDATE walkers SET position=? WHERE uid=?',JSON.stringify({map:c.map,x,y}),c.uid);
 }
 function arrive(c){
   run('INSERT OR IGNORE INTO visits(uid,map) VALUES(?,?)',c.uid,c.map);
   run('INSERT INTO places(uid,map,seen) VALUES(?,?,?) ON CONFLICT(uid,map) DO UPDATE SET seen=excluded.seen',c.uid,c.map,Date.now());
   if(c.origin&&c.origin!==c.map){
     const table=c.direct?'jumps':'routes';
     run('INSERT OR IGNORE INTO '+table+' VALUES(?,?,?)',c.uid,c.origin,c.map);
   }
 }
 function journal(c){
   return {type:'journal',home:c.home,visits:query('SELECT v.map,star,seen,x,y,label FROM visits v LEFT JOIN places USING(uid,map) WHERE v.uid=? ORDER BY seen DESC,v.rowid DESC',c.uid),
     jumps:query('SELECT src,dst FROM jumps WHERE uid=?',c.uid),
     routes:query('SELECT src,dst FROM routes WHERE uid=?',c.uid)};
 }
 function cell({map,x,y,slot}){
   return query('SELECT body FROM edits WHERE map=? AND x=? AND y=? AND slot=?',map,x,y,slot)[0]?.body??null;
 }
 function record(c,m,edit){
   const {map,x,y}=m,slot=m.kind==='erase'?m.slot:['upper','lower'].includes(m.kind)?m.kind:'event';
   if(!['event','lower','upper'].includes(slot)||!Number.isInteger(x)||!Number.isInteger(y))return false;
   const key={map,x,y,slot},prior=cell(key);
   if(!edit(m))return false;
   const next=cell(key);
   if(next!==prior){
     run('UPDATE history SET status=-1 WHERE uid=? AND map=? AND status=0',c.uid,map);
     run('INSERT INTO history(uid,map,x,y,slot,prior,replacement) VALUES(?,?,?,?,?,?,?)',c.uid,map,x,y,slot,prior,next);
   }
   return true;
 }
 function move(c,m){
   const {map,x,y,id}=m;
   const row=query("SELECT x,y,body FROM edits WHERE map=? AND id=? AND slot='event'",map,id)[0];
   if(!row||row.x!==m.fromX||row.y!==m.fromY||JSON.parse(row.body).house||cell({map,x,y,slot:'event'}))return false;
   run('UPDATE edits SET x=?,y=? WHERE id=?',x,y,id);
   run('UPDATE history SET status=-1 WHERE uid=? AND map=? AND status=0',c.uid,map);
   run("INSERT INTO history(uid,map,x,y,slot,prior,replacement,sourceX,sourceY) VALUES(?,?,?,?,'event',NULL,?,?,?)",c.uid,map,x,y,row.body,row.x,row.y);
   return true;
 }
 function revert(c,undo){
   const h=query('SELECT * FROM history WHERE uid=? AND map=? AND status=? ORDER BY id '+(undo?'DESC':'ASC')+' LIMIT 1',c.uid,c.map,+undo)[0];
   if(h?.sourceX!=null){
     const src={...h,x:h.sourceX,y:h.sourceY},[a,b]=undo?[h,src]:[src,h];
     if(cell(a)!==h.replacement||cell(b))return false;
     run("UPDATE edits SET x=?,y=? WHERE map=? AND x=? AND y=? AND slot='event'",b.x,b.y,c.map,a.x,a.y);
     run('UPDATE history SET status=? WHERE id=?',+!undo,h.id);return true;
   }
   if(!h||cell(h)!==(undo?h.replacement:h.prior))return false;
   const values=[h.map,h.x,h.y,h.slot],body=undo?h.prior:h.replacement;
   if(body===null)run('DELETE FROM edits WHERE map=? AND x=? AND y=? AND slot=?',...values);
   else run('INSERT INTO edits VALUES(NULL,?,?,?,?,?) ON CONFLICT(map,x,y,slot) DO UPDATE SET body=excluded.body',...values,body);
   run('UPDATE history SET status=? WHERE id=?',+!undo,h.id);
   return true;
 }
 function history(map){
   return query('SELECT h.id,h.x,h.y,h.slot,h.status,p.name FROM history h JOIN profiles p ON p.rowid=h.uid WHERE h.map=? ORDER BY h.id DESC LIMIT 20',map);
 }
 return {arrive,move,run,query,transaction,load,save,journal,record,revert,history,close:()=>clearInterval(timer)};
}
