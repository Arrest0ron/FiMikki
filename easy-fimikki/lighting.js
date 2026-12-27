'use strict';
// Light centres are measured in original game pixels above the floor.
const lights={
 light:[18,56,'255,189,90'],shade:[18,56,'255,189,90'],
 floorlamp:[26,74,'255,236,163'],hearth:[9,64,'255,113,42'],
 lantern:[15,44,'255,147,94'],neon:[26,62,'101,224,255'],
 storm:[20,52,'143,159,255']
};
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
let lastLighting='',geometry=null,walkerScreen=[0,0];
function receiveGeometry(id,left,top,bits,loopX,loopY){
 if(id!==map||!room)return;
 if(geometry?.left===left&&geometry.top===top&&geometry.bits===bits)return;
 geometry={left,top,bits,loopX,loopY};
 lastLighting='';
}
function passage(x,y){
 const col=x-geometry.left,row=y-geometry.top;
 if(col<0||row<0||col>=34||row>=29)return 0;
 return geometry.bits.charCodeAt(row*34+col)-65;
}
// RPG Maker directional flags: down 1, left 2, right 4, up 8.
// Walk a ray across cell boundaries. Both faces must admit light.
function wallDistance(x,y,dx,dy,limit,solid){
 const sx=Math.sign(dx),sy=Math.sign(dy),strideX=16/Math.abs(dx),strideY=16/Math.abs(dy);
 let ax=strideX/2,ay=strideY/2,mask=passage(x,y);
 while(Math.min(ax,ay)<limit){
   const horizontal=ax<ay,d=horizontal?ax:ay;
   const out=horizontal?(sx>0?4:2):(sy>0?1:8);
   const into=horizontal?(sx>0?2:4):(sy>0?8:1);
   if(!(mask&out))return d;
   if(horizontal){x+=sx;ax+=strideX}else{y+=sy;ay+=strideY}
   mask=passage(x,y);
   if(!(mask&into)||solid.has((y-geometry.top)*34+x-geometry.left))return d;
 }
 return limit;
}
const rays=Array.from({length:720},(_,i)=>{
 const angle=(i+.5)*Math.PI/360;
 return [Math.cos(angle),Math.sin(angle)];
});
function lightBoundary(tx,ty,r,solid,walkers){
 const x=tx*16+8-camera[0],y=ty*16+8-camera[1];
 const bodies=walkers.map(([px,py])=>[px-x,py-y]).filter(([a,b])=>Math.hypot(a,b)>6&&Math.hypot(a,b)<r+6);
 const path=new Path2D();
 for(const [dx,dy] of rays){
   let distance=wallDistance(tx,ty,dx,dy,r,solid);
   for(const [a,b] of bodies){
     const along=a*dx+b*dy,across=a*dy-b*dx;
     if(along>0&&along<distance&&Math.abs(across)<5)
       distance=Math.min(distance,along+Math.sqrt(25-across*across));
   }
   path.lineTo(x+dx*distance,y+dy*distance);
 }
 path.closePath();return path;
}
function nearCamera(o){
 const unwrap=(tile,offset,size,loop,half)=>loop?tile+size*Math.round(((offset+half)/16-tile)/size):tile;
 return [unwrap(o.x,camera[0],room.width,geometry?.loopX,160),unwrap(o.y,camera[1],room.height,geometry?.loopY,120)];
}
function shadowCasters(){
 const walkers=[],solid=new Set();
 if(!localPose.hidden&&!localPose.jump)walkers.push([walkerScreen[0]+easy.seatX,walkerScreen[1]+easy.seatY-8]);
 for(const p of peers.values())if(!p.hidden&&!p.jump){
   const [x,y]=nearCamera(session.seats?.[p.id]||p);
   walkers.push([x*16+8-camera[0],y*16+8-camera[1]]);
 }
 for(const o of room.items){
   if(o.tile||Object.hasOwn(lights,o.kind)||!['box','wardrobe','hutch','shelf','cabinet','library','bookcase','clock','tree','dresser','screen','tv'].includes(o.kind))continue;
   const [x,y]=nearCamera(o),col=x-geometry.left,row=y-geometry.top;
   if(col>=0&&col<34&&row>=0&&row<29)solid.add(row*34+col);
 }
 return {walkers,solid};
}
function clearLighting(){
 const canvas=document.getElementById('lighting');
 canvas.getContext('2d').clearRect(0,0,320,240);
 lastLighting='';
}
function illuminate(now){
 const sources=placed.filter(o=>Object.hasOwn(lights,o.kind));
 easy.shadows=!!(opts.lighting&&opts.shadows&&sources.some(o=>session.on?.includes(o.id)));
 if(!opts.lighting||!sources.length||(easy.shadows&&!geometry)){
   if(lastLighting)clearLighting();
   return;
 }
 const on=sources.filter(o=>session.on?.includes(o.id));
 const storm=on.some(o=>o.kind==='storm')&&opts.lightning&&!reducedMotion.matches;
 // One soft cloud burst per cycle. No rapid pulses.
 const phase=storm?(now-session.stormAt)%12000:0;
 const flash=phase>=0&&phase<1300?Math.sin(phase*Math.PI/1300)**2:0;
 const blocked=easy.shadows&&geometry;
 const {walkers,solid}=blocked?shadowCasters():{walkers:[],solid:new Set()};
 const key=[map,...camera,opts.dusk,flash,!!blocked,walkers,[...solid],...on.map(o=>[o.kind,o.x,o.y])].join('|');
 if(lastLighting===key)return;
 lastLighting=key;
 const canvas=document.getElementById('lighting'),ctx=canvas.getContext('2d');
 ctx.clearRect(0,0,320,240);
 if(opts.dusk&&map>=8000){
   ctx.fillStyle='rgba(8,10,35,.48)';ctx.fillRect(0,0,320,240);
 }
 function pool(x,y,r,color,strength){
   const g=ctx.createRadialGradient(x,y,0,x,y,r);
   g.addColorStop(0,'rgba('+color+','+strength+')');
   g.addColorStop(.48,'rgba('+color+','+strength*.42+')');
   g.addColorStop(1,'rgba('+color+',0)');
   ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
 }
 const visible=on.map(o=>{
   const [height,r,color]=lights[o.kind];
   const [tx,ty]=nearCamera(o);
   return [tx*16+8-camera[0],ty*16+16-height-camera[1],r,color,tx,ty];
 }).filter(([x,y,r])=>x>-r&&y>-r&&x<320+r&&y<240+r);
 // Clip both passes with the same polygon. Punch all holes in ambient
 // darkness first so overlapping lights never erase one another's tint.
 for(const v of visible)if(blocked)v.push(lightBoundary(v[4],v[5],v[2]+24,solid,walkers));
 for(const ambient of [true,false]){
   for(const [x,y,r,color,tx,ty,path] of visible){
     ctx.save();
     if(path)ctx.clip(path);
     if(ambient){
       ctx.globalCompositeOperation='destination-out';
       pool(x,y,r,'0,0,0',1);
     }else{
       pool(x,y,r,color,.25);pool(x,y,11,color,.66);
     }
     ctx.restore();
   }
 }
 if(flash){
   ctx.fillStyle='rgba(185,205,255,'+flash*.23+')';
   ctx.fillRect(0,0,320,240);
 }
}

// Each player chooses the density. The shared globe supplies the start time.
let raining=false;
const drops=Array.from({length:210},(_,i)=>{
 const scatter=n=>{const v=Math.sin(n*127.1+311.7)*43758.5453;return v-Math.floor(v)};
 return {depth:scatter(i*3),x:scatter(i*3+1)*340,phase:scatter(i*3+2)*260};
});
function drawRain(now){
 const level=+$('rainLevel').value;
 const active=level&&!reducedMotion.matches&&placed.some(o=>o.kind==='storm'&&session.on?.includes(o.id));
 if(!active&&!raining)return;
 const ctx=$('rain').getContext('2d');
 ctx.clearRect(0,0,320,240);
 raining=!!active;
 if(!active)return;
 const t=(now-session.stormAt)/1000;
 const wind=level*9*t+5*Math.sin(t*1.6);
 ctx.fillStyle='rgba(42,67,103,'+level*.045+')';
 ctx.fillRect(0,0,320,240);
 for(let i=0;i<[0,48,112,210][level];i++){
   const drop=drops[i],depth=drop.depth;
   const speed=100+depth*115+level*32;
   const cycle=t*speed+drop.phase;
   const y=cycle%260-10;
   const x=((drop.x+Math.floor(cycle/260)*91.3-wind-camera[0]*depth)%340+340)%340-8;
   const length=2+Math.floor(depth*(2+level*2));
   ctx.fillStyle='rgba(184,216,255,'+(.15+depth*.37)+')';
   for(let j=0;j<length;j++)ctx.fillRect(Math.floor(x-j*level*.08),Math.floor(y)+j,1,1);
 }
}
