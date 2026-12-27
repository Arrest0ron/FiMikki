'use strict';
// Capture only the native game surface. Chat and browser controls stay out of previews.
let atlasUid,atlasSelection,savedOnly=false,stillAt='',stillSince=0,remembered='',nextPhoto=0;
const photos=new Map(),fetching=new Set();
const photoDB=new Promise(resolve=>{
 const request=indexedDB.open('easy-room-previews',1);
 request.onupgradeneeded=()=>request.result.createObjectStore('photos');
 request.onsuccess=()=>resolve(request.result);
 request.onerror=()=>resolve(null);
}).catch(()=>null);
function newPlace(){
 stillSince=performance.now();stillAt=remembered='';nextPhoto=stillSince+1300;
}
function trackPlace(){
 if(!room||!ready||!self||!atlasUid)return;
 const now=performance.now(),at=map+'/'+self.x+'/'+self.y;
 if(at!==stillAt||localPose.hidden||localPose.jump){stillSince=now;stillAt=at;return}
 if(now-stillSince>550&&remembered!==at){
   remembered=at;send({type:'remember',...self});
 }
 if(now<nextPhoto||now-stillSince<200)return;
 nextPhoto=now+1800;
 const source=$('game').contentDocument?.querySelector('canvas');
 if(!source)return;
 try{
   const shot=document.createElement('canvas');shot.width=224;shot.height=168;
   const ctx=shot.getContext('2d');ctx.drawImage(source,0,0,224,168);
   const pixels=ctx.getImageData(0,0,224,168).data;
   let bright=0;
   for(let i=0;i<pixels.length;i+=64)if(pixels[i]+pixels[i+1]+pixels[i+2]>55)bright++;
   if(bright<35)return;
   const url=shot.toDataURL('image/webp',.85),id=map,key=atlasUid+'/'+id;
   nextPhoto=now+12000;
   if(photos.get(id)===url)return;
   photos.set(id,url);setPhoto(id,url);
   photoDB.then(db=>db?.transaction('photos','readwrite').objectStore('photos').put(url,key)).catch(()=>{});
 }catch{ /* use a catalog thumbnail when the game canvas cannot be read */ }
}
function setPhoto(id,url){
 for(const el of document.querySelectorAll('[data-photo="'+id+'"]')){
   if(el.tagName==='IMG')el.src=url;else el.setAttribute('href',url);
   el.hidden=false;
 }
}
function photo(id){
 if(photos.has(id))return photos.get(id);
 if(!fetching.has(id)){
   fetching.add(id);
   photoDB.then(db=>{
     if(!db)return;
     const r=db.transaction('photos').objectStore('photos').get(atlasUid+'/'+id);
     r.onsuccess=()=>{if(r.result&&!photos.has(id)){photos.set(id,r.result);setPhoto(id,r.result)}};
   }).catch(()=>{});
 }
 return world.nodes.some(n=>n.id===id&&!n.custom)?'/atlas/'+id+'.webp':'';
}
const familiar={2:'Bedroom',4:'Dream bedroom',5:'Dream balcony',10:'Door room',20:'Library'};
function placeTitle(v){
 return v.label||familiar[v.map]||world.nodes.find(n=>n.id===v.map)?.name.replace(/^MAP\d+\s*/i,'')||'Map '+number(v.map);
}
function when(v){
 return v.seen?new Date(v.seen).toLocaleString('en',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Earlier visit';
}
function thumbnail(id){
 const img=new Image();img.alt='';img.dataset.photo=id;img.loading='lazy';
 const url=photo(id);if(url)img.src=url;else img.hidden=true;
 img.onerror=()=>img.hidden=true;
 return img;
}
function placeCard(v,action){
 const b=button('',action),label=document.createElement('span'),sub=document.createElement('small');
 b.className='placeCard';b.dataset.room=v.map;
 label.textContent=(v.star?'★ ':'')+placeTitle(v);
 sub.textContent=(v.map===map?'YOU ARE HERE · ':'')+number(v.map)+' · '+when(v);
 label.append(sub);b.append(thumbnail(v.map),label);
 return b;
}
function returnTo(v,spawn=false){
 if(!room||!v)return;
 const exact=!spawn&&v.x!=null&&v.y!=null;
 send({type:'travel',target:v.map,...(exact?{tx:v.x,ty:v.y}:{})});
 if($('atlas').open)$('atlas').close();
 back();
}
function refreshAtlas(){
 if(!journal)return;
 if(!journal.visits.some(v=>v.map===map))return;
 const others=journal.visits.filter(v=>v.map!==map);
 $('previous').hidden=!others.length;
 if(others.length){
   $('previous').replaceChildren(thumbnail(others[0].map),'↶ Back to '+placeTitle(others[0]));
   $('previous').onclick=()=>returnTo(others[0]);
 }
 $('recent').replaceChildren(...others.slice(0,3).map(v=>placeCard(v,()=>returnTo(v))));
 if($('atlas').open)renderAtlas();
}
function detailsFor(v){
 if(!v)return;
 const panel=$('placeDetails'),h=document.createElement('h2'),meta=document.createElement('p');
 h.textContent=placeTitle(v);
 meta.textContent='Map '+number(v.map)+' · '+when(v)+(v.map===map?' · You are here':'');
 const star=button(v.star?'★ Saved':'☆ Save place',()=>send({type:'bookmark',target:v.map}));
 panel.replaceChildren(thumbnail(v.map),h,meta);
 if(v.map!==map){
   const go=button(v.x!=null?'Return to last spot':'Travel here',()=>returnTo(v));
   go.className='selected';go.id='returnHere';panel.append(go);
   if(v.x!=null)panel.append(button('Use map entrance instead',()=>returnTo(v,true)));
 }
 panel.append(star);
 $('placeName').value=v.label||'';
 const exits=journal.routes.filter(r=>r.src===v.map);
 if(exits.length){
   const heading=document.createElement('h3');heading.textContent='Known exits';panel.append(heading);
   for(const e of exits){
     const dest=journal.visits.find(p=>p.map===e.dst);
     if(dest)panel.append(button('→ '+placeTitle(dest),()=>selectPlace(e.dst)));
   }
 }
}
const positions=new Map();
let atlasScale=1,atlasX=0,atlasY=0,atlasDrag;
function selectPlace(id,center=true){
 const v=journal.visits.find(v=>v.map===id);if(!v)return;
 atlasSelection=id;detailsFor(v);
 for(const el of document.querySelectorAll('#atlas [data-room]'))el.classList.toggle('picked',+el.dataset.room===id);
 if(center&&positions.has(id)){
   [atlasX,atlasY]=positions.get(id);atlasScale=1;atlasView();
 }
}
function listing(){
 const term=$('findPlace').value.trim().toLowerCase();
 const found=journal.visits.filter(v=>(!savedOnly||v.star)&&
   (placeTitle(v)+' '+number(v.map)+' '+(world.nodes.find(n=>n.id===v.map)?.name||'')).toLowerCase().includes(term));
 $('gallery').replaceChildren(...found.map(v=>placeCard(v,()=>selectPlace(v.map))));
 if(!found.length)$('gallery').textContent=savedOnly?'No saved places match.':'No places found.';
 $('latest').classList.toggle('selected',!savedOnly);$('favorites').classList.toggle('selected',savedOnly);
 if(found.length&&(term||savedOnly))selectPlace(found[0].map);
}
function atlasView(){
 const svg=$('journey'),w=svg.clientWidth/atlasScale,h=svg.clientHeight/atlasScale;
 if(w&&h)svg.setAttribute('viewBox',[atlasX-w/2,atlasY-h/2,w,h].join(' '));
}
function fitPlaces(){
 const pts=[...positions.values()];if(!pts.length)return;
 const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),w=Math.max(...xs)-Math.min(...xs),h=Math.max(...ys)-Math.min(...ys);
 atlasX=Math.min(...xs)+w/2;atlasY=Math.min(...ys)+h/2;
 atlasScale=Math.min(1.15,$('journey').clientWidth/(w+230),$('journey').clientHeight/(h+245));atlasView();
}
function renderAtlas(){
 const svg=$('journey'),visits=journal.visits;
 $('placeCount').textContent=visits.length+' places · '+journal.routes.length+' crossings';
 svg.replaceChildren();positions.clear();
 const link=(tag,attrs,parent=svg)=>svgNode(tag,attrs,parent);
 const adjacency=new Map(visits.map(v=>[v.map,new Set()]));
 const edges=new Map();
 for(const [list,direct] of [[journal.routes,false],[journal.jumps||[],true]])for(const {src,dst} of list){
   if(!adjacency.has(src)||!adjacency.has(dst)||src===dst)continue;
   adjacency.get(src).add(dst);adjacency.get(dst).add(src);
   const key=[Math.min(src,dst),Math.max(src,dst)].join('/');
   if(!edges.has(key))edges.set(key,{src,dst,direct});
 }
 // Breadth-first layers keep the current room and its neighbors together.
 // Separate components get their own rows without invented connections.
 let bottom=0;
 for(const start of new Set([map,...adjacency.keys()])){
   if(!adjacency.has(start)||positions.has(start))continue;
   const queue=new Map([[start,0]]),layers=[];
   for(const [id,d] of queue){
     (layers[d]??=[]).push(id);
     for(const other of adjacency.get(id))if(!queue.has(other))queue.set(other,d+1);
   }
   const rows=Math.max(...layers.map(l=>l.length));
   layers.forEach((layer,d)=>layer.forEach((id,i)=>positions.set(id,[d*255,bottom+(i+(rows-layer.length)/2)*185])));
   bottom+=rows*185+35;
 }
 for(const {src,dst,direct} of edges.values()){
   const [x,y]=positions.get(src),[a,b]=positions.get(dst);
   const path=x===a?'M'+x+' '+y+' C'+(x+155)+' '+y+' '+(a+155)+' '+b+' '+a+' '+b:
     'M'+x+' '+y+' C'+((x+a)/2)+' '+y+' '+((x+a)/2)+' '+b+' '+a+' '+b;
   link('path',{d:path,fill:'none',stroke:direct?'#e7ac78':'#72d6bd','stroke-width':3,'stroke-dasharray':direct?'6 6':'none'});
 }
 for(const v of visits){
   const [x,y]=positions.get(v.map),title=placeTitle(v);
   const g=link('g',{'data-room':v.map,transform:'translate('+x+' '+y+')',class:v.map===map?'here':'',role:'button','aria-label':title});
   link('rect',{x:-91,y:-72,width:182,height:144,rx:11},g);
   const src=photo(v.map);
   if(!src)link('text',{x:0,y:-16,'text-anchor':'middle'},g).textContent='No preview yet';
   const image=link('image',{x:-85,y:-66,width:170,height:90,'data-photo':v.map,preserveAspectRatio:'xMidYMid slice'},g);
   if(src)image.setAttribute('href',src);
   link('text',{x:-80,y:43,'font-weight':700},g).textContent=(v.star?'★ ':'')+(title.length>19?title.slice(0,17)+'…':title);
   link('text',{x:-80,y:61,class:'caption'},g).textContent=(v.map===journal.visits.find(p=>p.map!==map)?.map?'LAST PLACE · ':'MAP ')+number(v.map);
   if(v.map===map){
     link('rect',{x:-70,y:-89,width:140,height:25,rx:10,style:'fill:#82f4d0;stroke:none'},g);
     link('text',{x:0,y:-72,'text-anchor':'middle',style:'fill:#0f2730;font-weight:800;font-size:12px'},g).textContent='▼ YOU ARE HERE';
   }
   link('title',{},g).textContent=title+' · '+when(v);
 }
 listing();selectPlace(positions.has(atlasSelection)?atlasSelection:map,false);
}
function setupAtlas(){
 const svg=$('journey');
 $('places').onclick=$('openAtlas').onclick=()=>{
   if(!journal?.visits.length||!room)return notice('Enter a room to start your map.');
   savedOnly=false;$('findPlace').value='';atlasSelection=map;
   $('atlas').showModal();renderAtlas();fitPlaces();
   if(atlasScale<.6)selectPlace(map);
 };
 $('closeAtlas').onclick=()=>$('atlas').close();
 $('atlas').onclose=back;
 $('locate').onclick=()=>selectPlace(map);
 $('fitPlaces').onclick=fitPlaces;
 $('latest').onclick=()=>{savedOnly=false;listing();selectPlace(map)};
 $('favorites').onclick=()=>{savedOnly=true;listing()};
 $('findPlace').oninput=listing;
 $('alias').onsubmit=e=>{e.preventDefault();send({type:'rename',target:atlasSelection,label:$('placeName').value})};
 function zoomBy(f){atlasScale=Math.min(2.5,Math.max(.06,atlasScale*f));atlasView()}
 $('closer').onclick=()=>zoomBy(1.2);$('farther').onclick=()=>zoomBy(1/1.2);
 svg.onwheel=e=>{e.preventDefault();zoomBy(e.deltaY<0?1.15:1/1.15)};
 svg.onpointerdown=e=>{
   atlasDrag={x:e.clientX,y:e.clientY,a:atlasX,b:atlasY,id:e.target.closest('g')?.dataset.room};
   svg.setPointerCapture(e.pointerId);
 };
 svg.onpointermove=e=>{
   if(!atlasDrag)return;
   atlasX=atlasDrag.a+(atlasDrag.x-e.clientX)/atlasScale;
   atlasY=atlasDrag.b+(atlasDrag.y-e.clientY)/atlasScale;atlasView();
 };
 svg.onpointerup=e=>{
   if(atlasDrag?.id&&Math.hypot(e.clientX-atlasDrag.x,e.clientY-atlasDrag.y)<6)selectPlace(+atlasDrag.id,false);
   atlasDrag=null;
 };
 svg.onpointercancel=()=>atlasDrag=null;
 window.addEventListener('resize',()=>{if($('atlas').open)atlasView()});
}
