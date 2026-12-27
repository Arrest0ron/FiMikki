import {chromium} from 'playwright-core';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'easy-play-'));
function launch(){const server=spawn(process.execPath,['server.mjs','--online'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...process.env,EASY_PORT:'5199',EASY_HOST:'127.0.0.1',EASY_DB:path.join(temp,'test.db')}});
server.stderr.pipe(process.stderr);
return server}
let server=launch(),browser;
const errors=[];
try{
 await once(server.stdout,'data',{signal:AbortSignal.timeout(8000)});
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--autoplay-policy=no-user-gesture-required']});
 const start=Date.now();
 async function open(){
   const p=await browser.newPage({viewport:{width:1250,height:840}});
   p.setDefaultTimeout(7500);
   
   p.on('response',r=>{if(r.url().includes('ef_furniture'))console.log(r.url());if(r.status()>=400)console.log(r.status(),r.url())});
   p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)});
   p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,200))});
   await p.goto('http://127.0.0.1:5199/');
   await p.waitForFunction(()=>window.easy&&room&&self?.x===10,null,{timeout:20000});
   return p;
 }
 const key=async(p,k)=>{await p.frameLocator('iframe').locator('canvas').focus();await p.keyboard.press(k,{delay:75});await p.waitForTimeout(360)};
 const click=(p,id)=>p.locator('#'+id).click();
 const a=await open();
 const tile=async(x,y)=>{
   const grid=a.locator('#grid'),r=await grid.boundingBox();
   await grid.click({position:{x:r.width*(x+.5)/20,y:r.height*(y+.5)/15}});
 };
 const build=()=>a.locator('[data-tab=build]').click();
 const world=()=>a.locator('[data-tab=world]').click();
 await world();await click(a,'home');
 await a.waitForFunction(()=>map===8000&&self?.x===10&&room?.items.some(o=>o.house));
 await build();
 assert.equal(await a.locator('#furnish button').count(),48);
 for(const [category,count] of Object.entries({'Light sources':6,Seating:8,Sleeping:6,'Tables & desks':6,Storage:8,'Plants & flowers':6,'Decor & electronics':8})){
   await a.locator('[data-category="'+category+'"]').click();
   assert.equal(await a.locator('#furnish button:visible').count(),count);
 }
 await a.locator('[data-category="Sleeping"]').click();
 await a.fill('#furnitureSearch','lilac');
 assert.equal(await a.locator('#furnish button:visible').count(),1);
 await a.fill('#furnitureSearch','');
 await a.locator('[data-category="All"]').click();
 const place=async(k,x,y)=>{
   await a.locator('[data-kind='+k+']').click();
   await tile(x,y);
   await a.waitForFunction(kind=>room.items.some(o=>o.kind===kind),k);
 };
 await place('lilacBed',10,8);
 await click(a,'focus');await key(a,'ArrowDown');await key(a,'z');
 await a.waitForFunction(()=>session.seats[myId]?.sleeping);
 await key(a,'z');await build();await click(a,'undo');
 await a.waitForFunction(()=>!room.items.some(o=>o.kind==='lilacBed'));
 await place('bench',10,8);
 await click(a,'focus');await key(a,'ArrowDown');await key(a,'z');
 await a.waitForFunction(()=>session.seats[myId]&&!session.seats[myId].sleeping);
 await key(a,'z');await build();await click(a,'undo');
 await a.waitForFunction(()=>!room.items.some(o=>o.kind==='bench'));
 console.log('Category counts, search, new bed and bench passed');
 await place('armchair',10,8);
 await click(a,'focus');await key(a,'ArrowDown');await key(a,'z');
 await a.waitForFunction(()=>session.seats[myId]);
 await key(a,'z');await build();
 await click(a,'move');await tile(10,8);await tile(12,9);
 await a.waitForFunction(()=>room.items.some(o=>o.kind==='armchair'&&o.x===12));
 await click(a,'undo');await a.waitForFunction(()=>room.items.some(o=>o.kind==='armchair'&&o.x===10));
 await click(a,'redo');await a.waitForFunction(()=>room.items.some(o=>o.kind==='armchair'&&o.x===12));
 await click(a,'flip');
 const kinds=await a.evaluate(()=>Object.keys(catalog).slice(1));
 for(const [i,k] of kinds.entries())await place(k,1+(i%8)*2,[2,4,6,8,10,12][Math.floor(i/8)]);
 await click(a,'focus');await a.waitForTimeout(600);
 const snapshot=async()=>sharp(await a.locator('#view').screenshot()).extract({left:30,top:60,width:730,height:405}).raw().toBuffer();
 const before=await snapshot();
 console.log('All 48 types, sitting, move, undo and redo passed',temp);
 await a.evaluate(()=>send({type:'edit',kind:'erase',slot:'event',x:10,y:12}));
 await a.waitForFunction(()=>$('notice').textContent.includes('Invalid'));
 await world();await a.fill('#mapId','2');await a.press('#mapId','Enter');
 await a.waitForFunction(()=>map===2&&self?.x===10);
 assert.equal(await a.evaluate(()=>room.items.some(o=>o.house)),false);
 await key(a,'ArrowRight');await world();await click(a,'relocate');
 await a.waitForFunction(()=>room.items.some(o=>o.house&&o.x===11));
 assert.equal(await a.evaluate(()=>room.items.filter(o=>o.house).length),1);
 await click(a,'home');await a.waitForFunction(()=>map===8000&&self&&room?.items.length===49);
 server.kill();await once(server,'exit');
 server=launch();await once(server.stdout,'data');
 await a.reload();
 await a.waitForFunction(()=>map===8000&&room?.items.length===49&&journal.home===8000);
 assert.equal(await a.evaluate(()=>room.items.filter(o=>o.furniture&&o.direction===1).length),47);
 assert.equal(await a.evaluate(()=>room.items.find(o=>o.house).tx),11);
 await a.waitForFunction(()=>self?.y===7);await a.waitForTimeout(600);
 
 for(let i=0;i<4;i++)await key(a,'ArrowDown');
 console.log('At door',await a.evaluate(()=>[localPose,room.items.find(o=>o.house)]));
 await key(a,'z');console.log('Exit',await a.evaluate(()=>[map,localPose]));await a.waitForFunction(()=>map===2&&self?.x===11);await a.waitForTimeout(500);
 await key(a,'ArrowDown');await key(a,'z');await a.waitForFunction(()=>map===8000&&room?.items.length===49);
 console.log('Server restart, owner recovery, furniture and both relocated doors passed');
 await a.waitForTimeout(2200);
 await a.locator('#view').screenshot({path:fileURLToPath(new URL('./house-preview.png',import.meta.url))});
 const after=await snapshot();
 assert.ok(before.equals(after),'Furniture area must render identically after restart and re-entry');
 console.log('Identical rendered furniture area after re-entry');
 await world();await click(a,'hideEntrance');
 await a.waitForFunction(()=>journal.address?.x===null);
 assert.equal(await a.evaluate(()=>room.items.length),49);
 await a.fill('#mapId','2');await a.press('#mapId','Enter');
 await a.waitForFunction(()=>map===2&&room&&self);
 assert.equal(await a.evaluate(()=>room.items.some(o=>o.house)),false);
 assert.deepEqual(errors,[]);
}finally{
 await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,'exit');
 fs.rmSync(temp,{recursive:true,force:true});
}


