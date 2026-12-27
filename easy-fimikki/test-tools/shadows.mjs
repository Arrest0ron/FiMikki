import {chromium} from 'playwright-core';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'easy-play-'));
function launch(){const server=spawn(process.execPath,['server.mjs','--online'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...process.env,EASY_PORT:'5196',EASY_HOST:'127.0.0.1',EASY_DB:path.join(temp,'test.db')}});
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
   await p.goto('http://127.0.0.1:5196/');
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

 const place=async(k,x,y)=>{
   await build();await a.locator('[data-kind='+k+']').click();await tile(x,y);
   await a.waitForFunction(kind=>room.items.some(o=>o.kind===kind),k);await click(a,'focus');
 };
 const toggle=async(k,x,y,arrow)=>{
   await place(k,x,y);await key(a,arrow);await key(a,'z');
   await a.waitForFunction(kind=>session.on.includes(placed.find(o=>o.kind===kind)?.id),k);
 };
 const pixel=(x,y)=>a.evaluate(([x,y])=>[...$('lighting').getContext('2d').getImageData(x,y,1,1).data],[x,y]);
 await toggle('floorlamp',9,7,'ArrowLeft');
 await a.waitForFunction(()=>geometry&&lastLighting.includes('true'));
 console.log('Original map masks',await a.evaluate(()=>[4,5,6,7].map(y=>passage(9,y))));
 const option=a.locator('#options label').filter({hasText:'Wall and character'}).locator('input');
 const wall=await pixel(152,70),lit=await pixel(152,89);
 console.log('Blocked and open',wall,lit);
 assert.equal(wall[3],0);assert.ok(lit[3]>0);
 await option.uncheck();await a.waitForTimeout(200);
 assert.ok((await pixel(152,70))[3]>0);
 await option.check();
 await world();await click(a,'home');
 await a.waitForFunction(()=>map===8000&&self?.x===10&&room?.items.some(o=>o.house));
 await a.waitForTimeout(450);
 await toggle('floorlamp',9,7,'ArrowLeft');
 await a.waitForFunction(()=>geometry&&passage(8,7)===15);
 const floor=await pixel(120,120),body=await pixel(184,120);
 await key(a,'ArrowDown');
 console.log('Walking shadow',body,await pixel(184,120));
 assert.ok((await pixel(184,120))[0]>body[0]);
 await a.evaluate(()=>send({type:'edit',kind:'lower',tile:5001,x:8,y:7}));
 await a.waitForFunction(()=>passage(8,7)===0);
 await a.waitForTimeout(150);
 const painted=await pixel(120,120);
 console.log('Floor and painted wall',floor,painted);
 assert.ok(floor[0]>painted[0]);
 await a.evaluate(()=>send({type:'undo'}));await a.waitForFunction(()=>passage(8,7)===15);
 await a.waitForTimeout(150);assert.deepEqual(await pixel(120,120),floor);
 await place('wardrobe',8,7);
 assert.deepEqual(await pixel(120,120),painted);
 await place('tree',10,6);await place('bookcase',11,8);
 await a.waitForTimeout(500);
 await a.locator('#view').screenshot({path:fileURLToPath(new URL('./shadows-preview.png',import.meta.url))});
 for(let i=0;i<3;i++)await key(a,'ArrowLeft');
 await toggle('hearth',7,7,'ArrowUp');
 const second=await pixel(120,120);
 assert.ok(second[0]>painted[0]);
 assert.ok((await pixel(152,102))[0]>150);
 await key(a,'z');assert.deepEqual(await pixel(120,120),painted);
 console.log('Independent sources on opposite sides passed',second);
 assert.deepEqual(errors,[]);
 console.log('Original wall, toggle, walking, map paint, undo and furniture passed');
}finally{
 await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,'exit');
 fs.rmSync(temp,{recursive:true,force:true});
}






