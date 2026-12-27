import {furniture} from './furniture.mjs';
const restTypes=['chair',...Object.keys(furniture).filter(k=>['Seating','Sleeping'].includes(furniture[k].category))];
// Session-only interactions. Durable placements are never rewritten by play.
export function interactions({items,cast,send,details,clients}){
 const rooms=new Map();
 function current(map){
   if(!rooms.has(map))rooms.set(map,{on:[],moves:{},seats:{},night:0});
   return rooms.get(map);
 }
 function broadcast(map){cast(map,{type:'session',map,...current(map)})}
 function stand(c){
   if(!c.map||!rooms.has(c.map))return;
   const seats=current(c.map).seats;
   if(seats[c.id]){delete seats[c.id];broadcast(c.map)}
 }
 function reconcile(map){
   const state=current(map),rows=items(map);
   const live=(id,kinds)=>rows.some(o=>o.id===+id&&kinds.includes(o.kind));
   state.on=state.on.filter(id=>live(id,['light','radio','fold','floorlamp','shade','hearth','lantern','neon','storm']));
   for(const [key,seat] of Object.entries(state.seats))if(!live(seat.id,restTypes)||!rows.some(o=>o.id===seat.id&&o.x===seat.x&&o.y===seat.y))delete state.seats[key];
   for(const [key,p] of Object.entries(state.moves))if(!live(key,['box'])||rows.some(o=>!o.tile&&o.x===p.x&&o.y===p.y))delete state.moves[key];
   broadcast(map);
 }
 function use(c,m){
   if(!c.last)return;
   const {map,last}=c,s=current(map),rows=items(map).filter(o=>!o.tile).map(o=>({...o,...s.moves[o.id]}));
   const o=rows.find(o=>o.id===m.id);
   if(!o||Math.abs(last.x-o.x)+Math.abs(last.y-o.y)!==1)return;
   const tell=text=>send(c,{type:'notice',text});
   switch(restTypes.includes(o.kind)?'rest':o.kind){
     case 'rest':
       if(s.seats[c.id])delete s.seats[c.id];
       else if(Object.values(s.seats).some(seat=>seat.id===o.id))return tell('Someone is already resting here.');
       else s.seats[c.id]={id:o.id,x:o.x,y:o.y,sleeping:furniture[o.kind]?.category==='Sleeping'};
       break;
     case 'shade':case 'hearth':case 'lantern':case 'neon':case 'storm':case 'floorlamp':case 'light':case 'radio':
       if(s.on.includes(o.id))s.on=s.on.filter(id=>id!==o.id);
       else {s.on.push(o.id);if(o.kind==='storm')s.stormAt=Date.now()}
       break;
     case 'box':{
       const x=2*o.x-last.x,y=2*o.y-last.y,r=details(map);
       if(x<0||y<0||x>=r.width||y>=r.height||rows.some(i=>i.x===x&&i.y===y)||
         [...clients].some(p=>p.map===map&&p.last?.x===x&&p.last.y===y))return tell('Blocked.');
       s.moves[o.id]={x,y};break;
     }
     case 'fold':{
       // Each traversal folds the far room around its centre on alternate visits.
       const r=details(o.target),reverse=!s.on.includes(o.id);
       if(reverse)s.on.push(o.id);else s.on=s.on.filter(id=>id!==o.id);
       send(c,{type:'travel',passage:true,map:o.target,x:reverse?r.width-1-o.tx:o.tx,y:reverse?r.height-1-o.ty:o.ty});
       break;
     }
     case 'gate':{
       const helpers=[...clients].filter(p=>p.map===map&&p.last&&p.uid!==c.uid&&Math.abs(p.last.x-o.x)+Math.abs(p.last.y-o.y)===1);
       if(!helpers.length)return tell('Two different walkers must stand beside this door.');
       for(const p of [c,helpers[0]])send(p,{type:'travel',passage:true,map:o.target,x:o.tx,y:o.ty});
       return;
     }
     case 'nightmare':s.night=Date.now()+15000;break;
     default:return;
   }
   broadcast(map);
 }
 return {current,stand,reconcile,use};
}
