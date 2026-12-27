'use strict';
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const guest=params.has('guest'),identity=guest?sessionStorage:localStorage;
if(guest){
 $('guest').hidden=true;
 document.querySelector('a[href="/?fresh"]').href='/?guest&fresh';
 document.querySelector('a[href="/?story"]').href='/?guest&story';
}
let socket,ready=false,map=0,room,me,skins={},pending=[],changes=null,travel=null,last='',flash=null;
let peers=new Map(),world={nodes:[],portals:[]},camera=[0,0],self=null;
const number=n=>String(n).padStart(4,'0');
const notice=text=>$('notice').textContent=text;
const send=msg=>{if(ready&&socket.readyState===1)transmit({map,...msg})};
function back(){
 $('game').contentDocument?.querySelector('canvas')?.focus();
}
function roster(){
 updateCompass();
 const names=[{name:me?.name+' (you)',...self},...peers.values()];
 $('players').replaceChildren(...names.map(p=>{
   const li=document.createElement('li');
   li.textContent=p.name+(p.x===undefined?'':' · '+p.x+', '+p.y);
   return li;
 }));
}
function clearPeers(){
 for(const id of peers.keys())pending.push({id,gone:true});
 peers.clear();roster();
}
function connect(){
 socket=new WebSocket('ws://'+location.host);
 socket.onopen=()=>transmit({type:'hello',delta:true,token:identity.easyToken});
 socket.onclose=()=>{
   ready=false;if(following)rejoinUntil=Date.now()+60000;following=null;directory=[];talk.clear();clearPeers();$('connection').textContent='Reconnecting…';setTimeout(connect,1400);
 };
 socket.onmessage=event=>{
   let m=JSON.parse(event.data);
   received+=event.data.length;
   if(network(m))return;
   if(m.type==='delta'){
     const prev=peers.get(m.id);if(!prev)return;
     m={...prev,action:undefined,flash:undefined,...m,type:'peer'};
   }
   switch(m.type){
     case 'welcome':
       atlasUid=m.uid;ready=true;identity.easyToken=m.token;skins=m.skins;
       $('skin').replaceChildren(...Object.keys(skins).map(s=>new Option(s,s)));
       $('connection').textContent='● Connected';
       last='';send({type:'join',resume:!!saved});
       // fall through
     case 'profile':
       me={name:m.name,skin:m.skin};$('name').value=m.name;$('skin').value=m.skin;
       easy.outfit=skins[m.skin]?.[0]||'';
       easy.outfitIndex=skins[m.skin]?.[1]||0;roster();break;
     case 'room':
       if(m.id!==map)return;
       room=m;palette.src='/tiles/'+map+'.png';
       $('place').textContent='Map '+number(map)+' · '+room.width+' × '+room.height;
       renderWorld();loadEdits(m);break;
     case 'edits':if(room)loadEdits(m);break;
     case 'graph':world=m;renderWorld();break;
     case 'action':{
       const p=peers.get(m.id);if(p)pending.push(visual({...p,move:false,action:m.action}));break;
     }
     case 'peer':{
       if(!room)return;
       const old=peers.get(m.id);
       m.move=!old||old.x!==m.x||old.y!==m.y;m.gone=false;
       trace(old,m);peers.set(m.id,{...m,action:undefined,flash:undefined});
       if(pending.length>=256)pending=[...peers.values()];else pending.push(visual(m));
       if(m.move||old.name!==m.name)roster();break;
     }
     case 'gone':peers.delete(m.id);pending.push({id:m.id,gone:true});roster();break;
     case 'travel':saved=null;travel={...m,travel:true};tab('people');back();break;
     case 'notice':notice(m.text);break;
     case 'say':{
       const row=document.createElement('div');row.textContent='['+m.channel+'] '+m.name+' · '+m.text;
       const history=$('history');history.append(row);
       if(history.childElementCount>100)history.firstChild.remove();
       history.scrollTop=history.scrollHeight;break;
     }
   }
 };
}
window.easy={
 notice,anchor:anchorName,lagFrames:0,geometry:receiveGeometry,shadows:false,
 action(action){send({type:'action',action})},
 outfit:'',outfitIndex:0,
 enter(id){
   newPlace();moving=null;moveStatus();resetRoom();map=id;room=null;self=null;changes=null;travel=null;pending=[];last='';peers.clear();flash=null;
   $('place').textContent=id?'Loading '+number(id):'Title screen';
   if(!id)$('history').replaceChildren();$('edits').replaceChildren();roster();send({type:'join',resume:!!saved});
 },
 flash(...f){flash=f},
 frame(id,x,y,face,speed,sprite,index,hidden,alpha,jump,pose,ox,oy,animation=0,px,py){
   if(id!==map)this.enter(id);
   camera=[ox,oy];walkerScreen=[px??x*16+8-ox,py??y*16+16-oy];
   if(self?.x!==x||self?.y!==y){self={x,y};roster()}
   const afk=Date.now()-activity>120000;
   const state={x,y,face,speed,sprite,index,hidden,alpha,jump,pose,animation,afk,sleep};
   localPose=state;
   const key=Object.values(state).join('|');
   if(ready&&(key!==last||flash)){
     last=key;
     send({type:'pose',...state,flash});
     $('look').textContent='Game sprite · '+sprite+' / '+index;flash=null;
   }
   trackPlace();dreamFrame();const updates=pending;pending=[];return updates;
 },
 take(id){
   if(id!==map)return null;
   if(travel){const next=travel;travel=null;return next}
   const diff=changes;changes=null;return diff;
 }
};
$('profile').onsubmit=e=>{e.preventDefault();send({type:'profile',name:$('name').value,skin:$('skin').value});back()};
$('chat').onsubmit=e=>{e.preventDefault();const input=e.target.querySelector('input');if(speak(input.value)){input.value='';back()}};
function tab(id){
 for(const b of document.querySelectorAll('[data-tab]')){
   $(b.dataset.tab).hidden=b.dataset.tab!==id;b.classList.toggle('selected',b.dataset.tab===id);
 }
 $('grid').hidden=id!=='build';
 $('hint').textContent=id==='build'?'Click a tile to edit · Back to game to walk':'Arrows to walk · Z to interact · X for menu · F1 settings';
}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>tab(b.dataset.tab);
$('focus').onclick=()=>{tab('people');back()};
function erase(x,y,slot){send({type:'edit',kind:'erase',x,y,slot})}
function setItems(items){
 room.items=items;changes={items,travel:false};
 $('count').textContent=items.length+' shared edits';
 $('edits').replaceChildren(...items.map(item=>{
   const {x,y,kind}=item,li=document.createElement('li'),b=document.createElement('button');
   b.textContent='×';b.onclick=()=>erase(x,y,item.tile?kind:'event');
   b.disabled=!!item.house;li.append(b,(item.house?'House '+item.house:catalog[kind]?.label||kind)+' · '+x+', '+y+(item.target?' → '+number(item.target):''));return li;
 }));
 notice('');
}
let selected=0;
const palette=new Image();
function drawPalette(){
 const upper=$('kind').value==='upper';
 const ctx=$('palette').getContext('2d');
 ctx.clearRect(0,0,192,192);
 if(!palette.naturalWidth)return;
 for(let i=0;i<144;i++){
   const j=upper?i+48:i;
   ctx.drawImage(palette,(upper?288:192)+Math.floor(j/96)*96+(j%6)*16,(Math.floor(j/6)%16)*16,16,16,(i%12)*16,Math.floor(i/12)*16,16,16);
 }
 ctx.strokeStyle='#ffbe78';ctx.strokeRect(selected%12*16+.5,Math.floor(selected/12)*16+.5,15,15);
 $('chip').textContent=room?.chip+' · '+((upper?10000:5000)+selected);
}
palette.onload=drawPalette;palette.onerror=()=>{$('chip').textContent='No chipset available';drawPalette()};
$('kind').onchange=()=>{
 const k=$('kind').value;selectDecor(k);$('appearance').hidden=k!=='visitor';
 $('speech').hidden=!catalog[k]&&!['cat','chair','visitor','note','remnant','decoration'].includes(k);
 $('script').hidden=$('action').hidden=!['cat','visitor'].includes(k);
 $('effectNote').hidden=$('action').hidden;
 $('destination').hidden=!['portal','gate','fold'].includes(k);$('paint').hidden=!['lower','upper'].includes(k);
 selected=0;drawPalette();
};
$('palette').onclick=e=>{
 selected=Math.floor(e.offsetX*12/e.target.clientWidth)+12*Math.floor(e.offsetY*12/e.target.clientHeight);drawPalette()
};
const grid=$('grid'),ctx=grid.getContext('2d');
function position(e){
 return [Math.floor((e.offsetX*320/grid.clientWidth+camera[0])/16),Math.floor((e.offsetY*240/grid.clientHeight+camera[1])/16)];
}
grid.onmousemove=e=>{
 const [x,y]=position(e);ctx.clearRect(0,0,320,240);
 previewDecor(x,y);
};
grid.onmouseleave=()=>ctx.clearRect(0,0,320,240);
grid.onclick=e=>{
 if(!room)return;
 const [x,y]=position(e),kind=$('kind').value;
 if(decorClick(x,y))return;
 if(catalog[kind]&&blocked(x,y))return notice('Choose an empty tile or use Move.');
 if(['erase','resetLower','resetUpper'].includes(kind))return erase(x,y,{erase:'event',resetLower:'lower',resetUpper:'upper'}[kind]);
 if(!self||self.x===x&&self.y===y)return notice('Move away from that tile first.');
 send({type:'edit',kind,x,y,emptyOnly:!!catalog[kind],flip:$('flip').classList.contains('selected'),look:$('npcLook').value,condition:$('condition').value,otherwise:$('otherwise').value,text:$('line').value,effect:$('effect').value,target:+$('target').value,tx:+$('tx').value,ty:+$('ty').value,tile:selected+(kind==='lower'?5000:10000)});
};
function visit(target){
 if(!room)return notice('Start the game first.');
 if($('graph').open)$('graph').close();
 send({type:'travel',target});
}
$('travel').onsubmit=e=>{e.preventDefault();visit(+$('mapId').value)};
$('create').onsubmit=e=>{e.preventDefault();const input=e.target.querySelector('input');if(room)send({type:'create',name:input.value});input.value=''};
function renderWorld(){
 const links=new Set(world.nodes.find(n=>n.id===map)?.links);
 for(const [a,b] of world.portals)if(a===map)links.add(b);
 function button(id){
   const b=document.createElement('button'),n=world.nodes.find(n=>n.id===id);
   b.textContent=number(id)+' · '+(n?.name||'Map');b.onclick=()=>visit(id);return b;
 }
 $('links').replaceChildren(...[...links].map(button));
 $('custom').replaceChildren(...world.nodes.filter(n=>n.custom).map(n=>button(n.id)));
 if($('graph').open)drawGraph();
}
const svg=$('network'),ns=svg.namespaceURI;
let zoom=1,panX=0,panY=0,drag=null;
function svgNode(type,attrs,parent=svg){
 const el=document.createElementNS(ns,type);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);parent.append(el);return el;
}
function drawGraph(){
 svg.replaceChildren();
 const filter=$('search').value.toLowerCase(),nodes=[...world.nodes],positions=new Map();
 for(const [a,b] of world.portals)for(const id of [a,b])if(!nodes.some(n=>n.id===id))nodes.push({id,name:'Map',links:[]});
 const cols=Math.ceil(Math.sqrt(nodes.length*.65));
 nodes.forEach((n,i)=>positions.set(n.id,[i%cols*165,Math.floor(i/cols)*86]));
 function edge(a,b,color){
   if(!positions.has(a)||!positions.has(b))return;
   const [x1,y1]=positions.get(a),[x2,y2]=positions.get(b);
   svgNode('line',{x1,y1,x2,y2,stroke:color,'stroke-width':color==='#f6bc71'?3:1});
 }
 for(const n of nodes)for(const other of n.links)edge(n.id,other,n.id===map?'#76dfd4':'#313a52');
 for(const [a,b] of world.portals)edge(a,b,'#f6bc71');
 let center;
 for(const n of nodes){
   const [x,y]=positions.get(n.id),label=number(n.id)+' '+n.name,hit=label.toLowerCase().includes(filter);
   if(!center&&(filter?hit:n.id===map))center=[x,y];
   const g=svgNode('g',{transform:'translate('+x+' '+y+')',opacity:hit?1:.24,'data-id':n.id});
   svgNode('rect',{x:-68,y:-20,width:136,height:40,rx:9,fill:n.id===map?'#1e716a':n.custom?'#834a39':'#292e47',stroke:'#697391'},g);
   svgNode('text',{'text-anchor':'middle',y:5},g).textContent=label.slice(0,13);
   svgNode('title',{},g).textContent=label;
 }
 [panX,panY]=center||[0,0];view();
}
function view(){
 const w=svg.clientWidth/zoom,h=svg.clientHeight/zoom;svg.setAttribute('viewBox',[panX-w/2,panY-h/2,w,h].join(' '));
}
function scale(f){zoom=Math.min(3,Math.max(.15,zoom*f));view()}
svg.onwheel=e=>{e.preventDefault();scale(e.deltaY<0?1.15:1/1.15)};
svg.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,a:panX,b:panY,id:e.target.closest('g')?.dataset.id};svg.setPointerCapture(e.pointerId)};
svg.onpointermove=e=>{if(drag){panX=drag.a+(drag.x-e.clientX)/zoom;panY=drag.b+(drag.y-e.clientY)/zoom;view()}};
svg.onpointerup=e=>{if(drag?.id&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)visit(+drag.id);drag=null};
svg.onpointercancel=()=>drag=null;
$('search').oninput=drawGraph;$('expand').onclick=()=>{$('graph').showModal();drawGraph()};
$('center').onclick=()=>{zoom=1;$('search').value='';drawGraph()};
$('plus').onclick=()=>scale(1.3);$('minus').onclick=()=>scale(1/1.3);$('close').onclick=()=>$('graph').close();
setupAtlas();setupCompanions();setupTogether();setupDecor().catch(()=>notice('Furniture catalog unavailable.'));connect();
$('game').src='/runtime.html?'+(params.has('story')?'':'new-game&easy-bedroom')+(guest?'&guest':'');
