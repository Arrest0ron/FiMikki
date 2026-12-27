const distance=(a,b)=>a&&b?Math.abs(a.x-b.x)+Math.abs(a.y-b.y):Infinity;
export function social({clients,send,book,clean}){
 const {run,query}=book;
 const online=()=>[...clients].filter(c=>c.token&&c.readyState===1);
 const tell=(c,text)=>send(c,{type:'notice',text});
 function refresh(){
   const list=online();
   const people=list.map(({uid,name,map,party,id})=>({uid,name,map,party,id}));
   for(const c of list){
     const friends=query('SELECT p.rowid uid,p.name FROM friends f JOIN profiles p ON p.rowid=f.friend WHERE f.uid=?',c.uid);
     send(c,{type:'directory',people,friends,party:c.party});
     if(c.follow){
       const target=list.find(p=>p.id===c.follow);
       if(!target)c.follow=null;
       send(c,{type:'follow',id:c.follow,map:target?.map});
     }
   }
 }
 function request(c,m){
   const list=online(),p=list.find(p=>p.id===m.to&&p!==c);
   switch(m.type){
     case 'ping':send(c,{type:'pong'});return true;
     case 'rally':{
       if(!c.party||!c.last||c.map!==m.map)return tell(c,'Join a party and enter a room first.');
       if(Date.now()<(c.nextRally||0))return true;
       c.nextRally=Date.now()+2500;
       const {x,y}=c.last;
       for(const other of list)if(other.party===c.party)
         send(other,{type:'rally',uid:c.uid,name:c.name,map:c.map,x,y});
       return true;
     }
     case 'regroup':
       if(!p?.last||!c.party||c.party!==p.party||!c.last||m.uid!==p.uid)return tell(c,'Choose an online party member.');
       send(c,{type:'travel',map:p.map,x:p.last.x,y:p.last.y});return true;
     case 'friend':
       if(p)run('INSERT OR IGNORE INTO friends VALUES(?,?)',c.uid,p.uid);
       else if(Number.isInteger(m.remove))run('DELETE FROM friends WHERE uid=? AND friend=?',c.uid,m.remove);
       refresh();return true;
     case 'party':
       if(m.leave)c.party=null;
       else if(p){
         c.party??=c.uid;
         p.invite={from:c.id,expires:Date.now()+60000};
         send(p,{type:'ask',kind:'invite',from:c.id,name:c.name});
       }else return true;
       run('UPDATE walkers SET party=? WHERE uid=?',c.party,c.uid);
       refresh();return true;
     case 'summon':
       if(p){p.summon={from:c.id,expires:Date.now()+60000};send(p,{type:'ask',kind:'summon',from:c.id,name:c.name})}
       return true;
     case 'decline':case 'accept':{
       if(!['invite','summon'].includes(m.kind))return true;
       const req=c[m.kind];c[m.kind]=null;
       if(!p||req?.from!==p.id||req.expires<Date.now())return tell(c,'Request expired.');
       if(m.type==='decline'){tell(p,c.name+' declined your request.');return true}
       if(m.kind==='invite'&&p.party){
         c.party=p.party;run('UPDATE walkers SET party=? WHERE uid=?',c.party,c.uid);refresh();
       }
       if(m.kind==='summon'&&c.last)send(p,{type:'travel',map:c.map,x:c.last.x,y:c.last.y});
       return true;
     }
     case 'follow':
       if(m.to&&!p)return tell(c,'That walker is offline.');
       const seen=new Set([c.id]);
       for(let walker=p;walker;walker=list.find(q=>q.id===walker.follow)){
         if(seen.has(walker.id)){send(c,{type:'follow',id:c.follow||null});return tell(c,'Following would create a loop.')}
         seen.add(walker.id);
       }
       c.follow=p?.id||null;refresh();
       if(p?.last&&c.map!==p.map)send(c,{type:'travel',map:p.map,x:p.last.x,y:p.last.y});
       return true;
     case 'say':{
       const text=clean(m.text,180),channel=m.channel||'room';
       if(!text||!c.map||m.map!==c.map)return true;
       if(channel==='party'&&!c.party)return tell(c,'Join a party first.');
       if(!['private','party','near','room'].includes(channel))return true;
       if(channel==='private'&&(!p||(m.uid!==undefined&&p.uid!==m.uid)))return tell(c,'Choose an online recipient.');
       for(const other of list){
         const local=other.map===c.map;
         const deliver=channel==='party'?other.party===c.party:channel==='private'?other===p||other===c:
           channel==='near'?local&&distance(c.last,other.last)<=6:local;
         if(deliver)send(other,{type:'say',channel,name:c.name,id:c.id,text,map:c.map});
       }
       return true;
     }
   }
   return false;
 }
 function discover(c){
   if(!c.party)return;
   for(const member of online())if(member!==c&&member.party===c.party){
     send(member,{type:'notice',text:c.name+' reached map '+c.map});
     if(member.map===c.map&&c.origin)run('INSERT OR IGNORE INTO routes VALUES(?,?,?)',member.uid,c.origin,c.map);
     send(member,book.journal(member));
   }
 }
 return {request,refresh,discover};
}
