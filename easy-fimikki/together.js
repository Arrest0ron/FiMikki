'use strict';
let myId,session={},directory=[],following=null,localPose,activity=Date.now(),sleep=false;
let received=0,sent=0,pingAt=0,rtt=0,frames=0;
let saved,first=true,journal,placed=[],talk=new Map(),trails=[],steps=0,nextEcho=0,paintAt=0;
let depth=0,conditions='';
function scriptState(){
 const party=directory.find(p=>p.id===myId)?.party;
 return {
   party:!!party&&directory.some(p=>p.party===party&&p.id!==myId&&p.map===map),
   lamp:placed.some(o=>Object.hasOwn(lights,o.kind)&&session.on?.includes(o.id)),
   changed:!!localPose&&(localPose.index!==0||localPose.sprite!=='syujinkou1')
 };
}
const opts={},directions=[[0,-1],[1,0],[0,1],[-1,0]];
const radio=new Audio('/games/lab/Music/0426.mp3');
radio.loop=true;radio.volume=.24;
function transmit(msg){
 const data=JSON.stringify(msg);sent+=data.length;socket.send(data);
}
function button(text,action){
 const b=document.createElement('button');b.textContent=text;b.onclick=action;return b;
}
function setupTogether(){
 for(const [key,label,initial] of [
   ['lighting','Local lamp glow',true],['shadows','Wall and character shadows',true],['dusk','Dim furnished rooms with lamps',true],['lightning','Storm globe · lightning flashes (optional)'],
   ['names','Show nicknames',true],['collision','Solid walkers'],['trails','Footprints'],
   ['echo','Replay the last journey'],['offline','Sleeping homeowners'],['remnants','Aging remnants',true],
   ['fold','Folded passages',true],['night','Shared nightmares'],['distort','Distortion with route depth'],['resonance','Matching transformation glow']
 ]){
   const el=document.createElement('input'),line=document.createElement('label');
   el.type='checkbox';el.checked=opts[key]=identity['easy.'+key]===undefined?!!initial:identity['easy.'+key]==='true';
   el.onchange=()=>{identity['easy.'+key]=opts[key]=el.checked;refreshVisuals();if(room)applySession()};
   line.append(el,label);$('options').append(line);
 }
 easy.mapVisible=visible=>$('view').classList.toggle('awayFromMap',!visible);
 setupStormSound();
 $('hideEntrance').onclick=()=>send({type:'hideEntrance'});
 const rainLevel=$('rainLevel');
 rainLevel.value=identity['easy.rain']||'0';
 rainLevel.onchange=()=>{identity['easy.rain']=rainLevel.value;drawRain(Date.now());syncStormSound()};
 easy.walk=walk;easy.use=use;easy.seatX=easy.seatY=0;
 $('game').addEventListener('load',()=>{
   $('game').contentDocument.addEventListener('keydown',()=>{activity=Date.now();sleep=false},true);
 });
 $('sleep').onclick=()=>{sleep=!sleep;activity=Date.now();back()};
 $('sound').onclick=()=>{radio.play().then(()=>{opts.audio=true;syncAudio();$('sound').textContent='Radio audio enabled'}).catch(()=>notice('Audio unavailable'))};
 for(const el of document.querySelectorAll('[data-emote]'))el.onclick=()=>{speak('* '+el.dataset.emote+' *');back()};
 for(const [key,type] of Object.entries({friend:'friend',invite:'party',leave:'party',follow:'follow',summon:'summon',star:'bookmark',undo:'undo',redo:'redo'})){
   $(key).onclick=()=>{send({type,to:key==='follow'&&following?0:+$('who').value,leave:key==='leave'});if(key==='follow')back()};
 }
 $('home').onclick=()=>journal?.home?visit(journal.home):send({type:'create',home:true,name:me.name+"'s house"});
 setInterval(()=>{
   if(!ready)return;
   if(room&&opts.remnants&&room.items.some(o=>o.kind==='remnant'&&o.direction!==2&&Date.now()-o.created>3600000))applySession();
   if(pingAt&&performance.now()-pingAt>16000){socket.close();return}
   if(!pingAt){pingAt=performance.now();send({type:'ping'})}
   $('debug').textContent=rtt+' ms RTT · '+Math.round(frames/2)+' updates/s\n'+received+' in / '+sent+' out (chars in 2s)\n'+peers.size+' peers · '+pending.length+' queued';
   received=sent=frames=0;
 },2000);
}
function speak(text){activity=Date.now();if(!ready||($('channel').value==='private'&&!byUid(recipient))){notice('Recipient unavailable. Your draft is still here.');return false}send({type:'say',text,channel:$('channel').value,to:+$('who').value,uid:recipient});return true}
function network(m){
 switch(m.type){
 case 'welcome':
   myId=m.id;pingAt=0;
   if(first&&!params.has('story')&&!params.has('fresh'))saved=m.previous;
   first=false;return false;
 case 'pong':rtt=Math.round(performance.now()-pingAt);easy.lagFrames=Math.min(6,Math.round(rtt*.03));pingAt=0;break;
 case 'directory':{
   updateDirectory(m);
   $('party').textContent=m.party?'Party · '+directory.filter(p=>p.party===m.party).map(p=>p.name).join(', '):'No party';
   $('friends').replaceChildren(...m.friends.map(p=>button((directory.some(o=>o.uid===p.uid)?'● ':'○ ')+p.name+' ×',()=>send({type:'friend',remove:p.uid}))));
   if(following&&!directory.some(p=>p.id===following))following=null;
   $('follow').textContent=following?'Stop following':'Follow';
   break;
 }
 case 'rally':showRally(m);break;
 case 'ask':{
   const action=m.kind==='invite'?'Join party with ':'Allow visit from ';
   const b=button(action+m.name,()=>{send({type:'accept',kind:m.kind,to:m.from});b.remove()});
   const row=document.createElement('div');
   row.append(b,button('Decline',()=>{send({type:'decline',kind:m.kind,to:m.from});row.remove()}));
   b.addEventListener('click',()=>row.remove());
   $('requests').append(row);setTimeout(()=>row.remove(),60000);break;
 }
 case 'follow':following=m.id;
   if(following){followUid=directory.find(p=>p.id===following)?.uid||0;rejoinUntil=0}
   else if(!rejoinUntil)followUid=0;
   updateCompass();$('follow').textContent=following?'Stop following':'Follow';break;
 case 'session':
   if(room&&m.map===map){session=m;applySession();refreshVisuals()}
   break;
 case 'journal':
   if(m.address||!m.home){
     const visible=m.address?.x!=null;
     $('address').textContent=m.address?'Return to map '+number(m.address.exterior)+(visible?' · Entrance '+m.address.x+', '+m.address.y:' · No exterior portal'):'Your house will be accessible from World. No portal will be placed here.';
     $('relocate').textContent=visible?'Move entrance here':'Place entrance here';
     $('hideEntrance').hidden=!visible;
   }
   $('relocate').hidden=!m.home||m.home===map;
   journal=m;refreshAtlas();
   const levels=new Map([[2,0]]);
   for(const [src,level] of levels)for(const edge of m.routes)if(edge.src===src&&!levels.has(edge.dst))levels.set(edge.dst,level+1);
   depth=levels.get(map)||0;
   $('home').textContent=m.home?'Visit '+number(m.home):'Create house';
   $('stats').textContent=m.visits.length+' worlds · '+m.routes.length+' crossings · depth '+depth;
   $('star').textContent=m.visits.some(v=>v.map===map&&v.star)?'Remove bookmark':'Bookmark';
   $('journal').replaceChildren(...[...m.visits].sort((a,b)=>b.star-a.star).map(v=>{
     const links=m.routes.filter(r=>r.src===v.map).map(r=>number(r.dst));
     return button((v.star?'★ ':'')+number(v.map)+(links.length?' → '+links.join(', '):''),()=>visit(v.map));
   }));break;
 case 'say':if(m.map===map)talk.set(m.id,{text:m.text,until:Date.now()+5000});return false;
 default:return false;
 }
 return true;
}
function resetRoom(){
 geometry=null;easy.shadows=false;clearLighting();session={};drawRain(Date.now());placed=[];syncStormSound();trails=[];talk.clear();radio.pause();steps=nextEcho=0;localPose=null;
 easy.seatX=easy.seatY=0;nameTags.clear();$('overlay').replaceChildren();$('game').style.filter='';
}
function loadEdits(m){
 placed=m.items;
 $('log').replaceChildren(...(m.history||[]).map(h=>{
   const li=document.createElement('li');li.textContent=h.name+' · '+h.slot+' '+h.x+', '+h.y+(h.status===1?'':' (undone)');return li;
 }));
 applySession();
 if(saved&&room&&map===2){
   const {map:target,x:tx,y:ty}=saved;saved=null;
   send({type:'travel',target,tx,ty});
 }
}
function syncAudio(){
 if(opts.audio&&placed.some(o=>o.kind==='radio'&&session.on?.includes(o.id)))radio.play().catch(()=>notice('Enable radio audio in People.'));
 else radio.pause();
}
function applySession(){
 const state=scriptState();
 conditions=JSON.stringify(state);
 const rows=placed.map(o=>{
   const item={...o,...session.moves?.[o.id]};
   if(o.condition&&!state[o.condition]){
     item.text=o.otherwise;delete item.effect;
   }
   if(o.kind==='fold'&&!opts.fold){item.kind='note';item.text='This passage is folded shut.'}
   if(o.kind==='light')Object.assign(item,{sprite:'ef_furniture_2',index:0,direction:0});
   if(o.kind==='radio'&&session.on?.includes(o.id))item.direction=1;
   if(o.kind==='remnant'&&opts.remnants&&Date.now()-o.created>3600000)item.direction=2;
   return item;
 });
 setItems(rows);syncAudio();syncStormSound();
}
function visual(m){
 const seat=session.seats?.[m.id];
 const pose=costume(m,seat);
 return seat?{...pose,x:seat.x,y:seat.y,pose:1,move:true}:pose;
}
function costume(m,seat){
 if(m.sprite!=='syujinkou1'||m.index)return m;
 if(m.sleep||m.afk||seat?.sleeping)return {...m,sprite:'Holdery_Sitting_Animaton_Universal_A',index:3};
 if(seat)return {...m,sprite:'syujinkou_sit_isu',index:0};
 return m;
}
function refreshVisuals(){
 for(const m of peers.values())pending.push(visual({...m,move:true,flash:undefined}));
}
function trace(old,m){
 if(old&&m.move&&opts.trails&&!old.hidden){
   trails.push({x:old.x,y:old.y,until:Date.now()+6000});if(trails.length>60)trails.shift();
 }
}
function walk(x,y,d){
 if(d>=0&&(following||rejoinUntil)){following=null;followUid=rejoinUntil=0;send({type:'follow'})}
 const p=peers.get(following);
 if(d<0&&p&&!p.hidden){
   const dx=p.x-x,dy=p.y-y;
   if(Math.abs(dx)+Math.abs(dy)>1)d=Math.abs(dx)>Math.abs(dy)?dx>0?1:3:dy>0?2:0;
 }
 if(d>=0&&opts.collision){
   const [dx,dy]=directions[d];
   for(const other of peers.values())if(!other.hidden&&other.x===x+dx&&other.y===y+dy)return -1;
 }
 return d;
}
function use(x,y,d){
 if(!room||!directions[d])return false;
 const [dx,dy]=directions[d];
 const item=room.items.find(o=>!o.tile&&o.x===x+dx&&o.y===y+dy);
 if(item?.kind==='fold'&&opts.fold){
   send({type:'use',id:item.id});return true;
 }
 if(!item)return false;
 const rest=['Sleeping','Seating'].includes(catalog[item.kind]?.category);
 if(!rest&&!Object.hasOwn(lights,item.kind)&&!['chair','radio','box','gate','nightmare'].includes(item.kind))return false;
 send({type:'use',id:item.id});return true;
}
// The player and remote sprites interpolate in EasyRPG. Follow their actual
// screen positions, keeping each label alive across movement and chat updates.
const nameTags=new Map();
function anchorName(id,x,y){
 const el=nameTags.get(id);
 if(!el)return;
 el.style.left=x/3.2+'%';el.style.top=(y-24)/2.4+'%';
}
function syncNameTags(now){
 for(const [id,el] of nameTags)if(id!==myId&&!peers.has(id)){
   el.remove();nameTags.delete(id);
 }
 function update(id,name,p){
   const bubble=talk.get(id),message=bubble?.until>now?bubble.text:'';
   const idle=p.afk||p.sleep||session.seats?.[id]?.sleeping;
   const title=[opts.names?name:'',idle?'z Z z':'',message].filter(Boolean).join('\n');
   let el=nameTags.get(id);
   if(p.hidden||!title){if(el){el.remove();nameTags.delete(id)}return}
   if(!el){
     el=document.createElement('span');el.dataset.walker=id;
     nameTags.set(id,el);$('overlay').append(el);
     anchorName(id,p.x*16+8-camera[0],p.y*16+16-camera[1]);
   }
   if(el.textContent!==title)el.textContent=title;
   const cls=message?'bubble':idle?'idle':'';
   if(el.className!==cls)el.className=cls;
 }
 update(myId,me.name,localPose);
 anchorName(myId,walkerScreen[0]+easy.seatX,walkerScreen[1]+easy.seatY);
 for(const [id,p] of peers)update(id,p.name,p);
}
function dreamFrame(){
 frames++;
 if(!room||!self)return;
 const now=Date.now(),seat=session.seats?.[myId];
 easy.seatX=seat?(seat.x-self.x)*16:0;easy.seatY=seat?(seat.y-self.y)*16+3:0;
 const base=skins[me.skin]||['syujinkou1',0];
 const dressed=costume({...localPose,sprite:base[0],index:base[1]},seat);
 easy.outfit=dressed.sprite==='syujinkou1'&&!dressed.index?'':dressed.sprite;
 easy.outfitIndex=dressed.index;
 syncNameTags(now);illuminate(now);drawRain(now);
 if(now<paintAt)return;
 paintAt=now+75;
 if(placed.some(o=>o.condition)&&JSON.stringify(scriptState())!==conditions)applySession();
 if(now>=nextEcho){
   nextEcho=now+310;
   const echo=opts.echo&&room.echo?.length?room.echo[steps++%room.echo.length]:null;
   const sleeper=opts.offline&&room.sleepers?.[0]&&!directory.some(p=>p.uid===room.sleepers[0].uid);
   for(const [id,p] of [[-1,echo],[-2,sleeper?{x:8,y:7,face:2,sprite:'Holdery_Sitting_Animaton_Universal_A',index:3}:null]]){
     pending.push(p?{id,...p,speed:4,move:true,gone:false,hidden:false,jump:false,pose:1,alpha:id===-1?5:2}:{id,gone:true});
   }
 }
 const labels=[];
 function label(p,text,cls='',height=24){
   const el=document.createElement('span');el.className=cls;el.textContent=text;
   el.style.left=((p.x*16+8-camera[0])/3.2)+'%';el.style.top=((p.y*16+16-height-camera[1])/2.4)+'%';labels.push(el);
 }
 trails=trails.filter(p=>p.until>now);
 if(opts.trails)for(const p of trails)label(p,'','trail',3);
 let glow=false;
 for(const p of [...peers.values(),{...localPose,id:myId,name:me.name}]){
   if(p.hidden)continue;

   if(opts.resonance&&myId!==p.id&&(p.index||p.sprite!=='syujinkou1')&&localPose.sprite===p.sprite&&localPose.index===p.index&&Math.hypot(p.x-self.x,p.y-self.y)<3)glow=true;
 }
 if(opts.offline&&room.sleepers?.length&&!directory.some(p=>p.uid===room.sleepers[0].uid))label({x:8,y:7},'z Z z','idle');
 if(opts.remnants)for(const item of placed)if(item.kind==='remnant')label(item,Date.now()-item.created>3600000?'·':'✧','idle');
 if(marker?.map===map&&marker.until>now)label(marker,'◆ Meet here','rally',14);
 for(const el of $('overlay').querySelectorAll('span:not([data-walker])'))el.remove();
 $('overlay').prepend(...labels);
 const dark=opts.night&&session.night>now;
 
 const filters=[];
 if(glow)filters.push('saturate(2) brightness(1.25)');
 
 if(dark)filters.push('hue-rotate(135deg) contrast(1.4) brightness(.65)');
 if(opts.distort)filters.push('hue-rotate('+Math.round(Math.min(90,depth*8)*Math.sin(now/4000))+'deg)');
 $('game').style.filter=filters.join(' ');
}

// A local mix independent of EasyRPG's music and radio playback.
const rainfall=new Audio(),rumble=new Audio();
rainfall.loop=true;
let stormTimer,stormStart;
function setupStormSound(){
 const volume=$('stormVolume'),thunder=$('thunder');
 volume.value=identity['easy.stormVolume']??'35';
 thunder.checked=identity['easy.thunder']==='true';
 volume.oninput=()=>{identity['easy.stormVolume']=volume.value;syncStormSound()};
 thunder.onchange=()=>{identity['easy.thunder']=thunder.checked;syncStormSound()};
 document.addEventListener('visibilitychange',syncStormSound);
 document.addEventListener('pointerdown',()=>{if(rainfall.paused)syncStormSound()},true);
 syncStormSound();
}
function syncStormSound(){
 const volume=+$('stormVolume').value/100,level=+$('rainLevel').value;
 $('stormPercent').textContent=Math.round(volume*100)+'%';
 const active=volume&&!document.hidden&&placed.some(o=>o.kind==='storm'&&session.on?.includes(o.id));
 if(active&&level){
   rainfall.volume=volume*[0,.24,.55,1][level];
   if(!rainfall.src)rainfall.src='/games/lab/Sound/PGR_env_rain.wav';
   if(rainfall.paused)rainfall.play().catch(e=>{if(e.name!=='AbortError')notice('Click the storm volume control to enable rain audio.')});
 }else rainfall.pause();
 rumble.volume=volume*.72;
 const start=active&&$('thunder').checked?session.stormAt:0;
 if(start===stormStart)return;
 clearTimeout(stormTimer);rumble.pause();stormStart=start;
 if(!start)return;
 // Every second flash, allowing the longest thunder recording to decay.
 function schedule(){
   const n=Math.max(0,Math.ceil((Date.now()-start-1850)/24000));
   stormTimer=setTimeout(()=>{
     if(start!==stormStart)return;
     rumble.src='/games/lab/Sound/PGR_env_thunder'+'ABC'[n%3]+'.wav';
     rumble.play().catch(()=>{});
     stormTimer=setTimeout(schedule,1000);
   },Math.max(0,start+1850+n*24000-Date.now()));
 }
 schedule();
}
