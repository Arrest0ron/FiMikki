'use strict';
let catalog={},moving=null;
const previews=new Map();
async function setupDecor(){
 let active='All';
 const hints={'Light sources':'Face a light and press Z to switch it.',Seating:'Press Z to sit. Press Z again or walk to stand.',Sleeping:'Press Z to rest. Press Z again or walk to wake up.'};
 function filter(){
   const term=$('furnitureSearch').value.toLowerCase().trim();
   let count=0;
   for(const b of $('furnish').children){
     const item=catalog[b.dataset.kind];
     b.hidden=(active!=='All'&&item.category!==active)||!item.label.toLowerCase().includes(term);
     if(!b.hidden)count++;
   }
   for(const b of $('collection').children){
     b.classList.toggle('selected',b.dataset.category===active);
     b.setAttribute('aria-pressed',String(b.dataset.category===active));
   }
   $('furnish').scrollTop=0;
   $('furnitureHint').textContent=count?(hints[active]||'Choose a piece to preview it on the map.'):'No matching pieces. Try All or clear the search.';
 }
 $('furnitureSearch').oninput=filter;
 $('move').onclick=()=>{moving=moving===null?true:null;moveStatus()};
 $('flip').onclick=()=>{$('flip').classList.toggle('selected');$('flip').setAttribute('aria-pressed',$('flip').classList.contains('selected'))};
 $('relocate').onclick=()=>send({type:'relocate'});
 grid.oncontextmenu=e=>{e.preventDefault();moving=null;moveStatus()};
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){moving=null;moveStatus()}});
 catalog=await (await fetch('/furniture.json')).json();
 const entries=Object.entries(catalog);
 const categories=[...new Set(entries.map(([,item])=>item.category))].sort();
 for(const group of ['All',...categories]){
   const items=entries.filter(([,item])=>group==='All'||group===item.category);
   const b=button(group+' · '+items.length,()=>{active=group;filter()});
   b.dataset.category=group;$('collection').append(b);
   if(group==='All')continue;
   const options=document.createElement('optgroup');options.label=group;
   for(const [kind,item] of items)options.append(new Option(item.label,kind));
   $('kind').append(options);
 }
 for(const [kind,item] of entries){
   const img=new Image();img.src='/furniture/'+kind+'.png';previews.set(kind,img);
   const b=button(item.label,()=>{$('kind').value=kind;$('kind').onchange()});
   b.title=hints[item.category]||item.category;
   b.dataset.kind=kind;b.prepend(img);$('furnish').append(b);
 }
 filter();
}
function moveStatus(){
 $('move').classList.toggle('selected',!!moving);
 $('move').textContent=moving?'Cancel move':'Move';
 $('cursor').textContent=moving===true?'Select an object to move.':moving?'Click an empty tile. Esc cancels.':'';
}
function selectDecor(kind){
 moving=null;moveStatus();
 for(const b of $('furnish').children)b.classList.toggle('selected',b.dataset.kind===kind);
 $('flip').disabled=!catalog[kind];
}
function blocked(x,y){
 return !room||map>=8000&&x===10&&y===7||x<0||y<0||x>=room.width||y>=room.height||
   [self,...peers.values(),...(room?.items||[])].some(o=>o&&!o.tile&&o.x===x&&o.y===y);
}
function previewDecor(x,y){
 const left=x*16-camera[0],top=y*16-camera[1];
 const kind=moving?.kind||$('kind').value;
 const obj=room?.items.find(o=>!o.tile&&o.x===x&&o.y===y);
 const invalid=moving===true?!obj||obj.house:(moving||catalog[kind])&&blocked(x,y);
 ctx.save();
 ctx.strokeStyle=invalid?'#ff7373':'#8de5cc';
 ctx.fillStyle=invalid?'#ff737348':'#8de5cc30';
 ctx.fillRect(left,top,16,16);ctx.strokeRect(left+.5,top+.5,15,15);
 const img=previews.get(kind);
 if(img?.naturalWidth&&moving!==true){
   ctx.globalAlpha=.72;ctx.imageSmoothingEnabled=false;
   ctx.translate(left+8,top+16);
   if(moving?moving.direction===1:$('flip').classList.contains('selected'))ctx.scale(-1,1);
   ctx.drawImage(img,-12,-32);
 }
 ctx.restore();
 $('cursor').textContent='Tile '+x+', '+y+(obj?' · '+(catalog[obj.kind]?.label||obj.kind):'')+(invalid?' · unavailable':'');
}
function decorClick(x,y){
 if(!moving)return false;
 if(moving===true){
   const o=room.items.find(i=>!i.tile&&i.x===x&&i.y===y);
   if(!o||o.house){notice('Select a placed object. Use World to relocate a house.');return true}
   moving=placed.find(i=>i.id===o.id);moveStatus();return true;
 }
 if(blocked(x,y)){notice('Choose an empty tile.');return true}
 send({type:'move',id:moving.id,fromX:moving.x,fromY:moving.y,x,y});
 moving=null;moveStatus();return true;
}
