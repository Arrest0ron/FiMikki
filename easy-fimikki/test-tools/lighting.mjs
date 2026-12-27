import {chromium} from 'playwright-core';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'easy-play-'));
function launch(){const server=spawn(process.execPath,['server.mjs','--online'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...process.env,EASY_PORT:'5198',EASY_HOST:'127.0.0.1',EASY_DB:path.join(temp,'test.db')}});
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
   await p.goto('http://127.0.0.1:5198/');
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
 const place=async(k,x,y)=>{
   await build();await a.locator('[data-kind='+k+']').click();await tile(x,y);
   await a.waitForFunction(kind=>room.items.some(o=>o.kind===kind),k);await click(a,'focus');
 };
 const toggle=async(k,x,y,arrow)=>{
   await place(k,x,y);await key(a,arrow);await key(a,'z');
   await a.waitForFunction(kind=>session.on.includes(placed.find(o=>o.kind===kind)?.id),k);
 };
 await toggle('floorlamp',9,7,'ArrowLeft');
 await toggle('neon',11,7,'ArrowRight');
 await a.check('#thunder');await toggle('storm',10,6,'ArrowUp');
 await a.waitForFunction(()=>lastLighting.includes('storm'));
 const far=()=>a.evaluate(()=>$('lighting').getContext('2d').getImageData(5,5,1,1).data[2]);
 await a.selectOption('#rainLevel','3');
 const rain=()=>a.evaluate(()=>$('rain').toDataURL());
 await a.waitForFunction(()=>raining);
 await a.waitForFunction(()=>rainfall.currentTime>0&&!rainfall.paused);
 await a.waitForFunction(()=>rumble.currentTime>0&&!rumble.paused);
 console.log('Original storm audio playing',await a.evaluate(()=>[rainfall.currentTime,rumble.currentTime]));
 await key(a,'x');
 await a.waitForFunction(()=>getComputedStyle($('lighting')).display==='none'&&getComputedStyle($('rain')).display==='none');
 await a.waitForTimeout(600);await key(a,'x');
 await a.waitForFunction(()=>getComputedStyle($('lighting')).display!=='none'&&getComputedStyle($('rain')).display!=='none');
 console.log('Menu overlay hide and restore passed');
 const first=await rain();await a.waitForTimeout(140);assert.notEqual(first,await rain());
 await a.locator('#view').screenshot({path:fileURLToPath(new URL('./rain-preview.png',import.meta.url))});
 await a.selectOption('#rainLevel','0');await a.waitForFunction(()=>!raining);
 await a.selectOption('#rainLevel','2');
 const base=await far();assert.ok(base<50);
 await a.locator('#options label').filter({hasText:'lightning flashes'}).locator('input').check();
 await a.waitForFunction(()=>$('lighting').getContext('2d').getImageData(5,5,1,1).data[2]>75,null,{timeout:14500});
 assert.ok(await a.evaluate(()=>raining));await a.emulateMedia({reducedMotion:'reduce'});await a.waitForFunction(()=>!raining);await a.waitForTimeout(250);assert.equal(await far(),base);
 await a.emulateMedia({reducedMotion:'no-preference'});await a.selectOption('#rainLevel','1');await a.waitForFunction(()=>raining);await key(a,'z');await a.waitForFunction(()=>session.on.length===2&&!raining&&rainfall.paused&&rumble.paused);
 await toggle('hearth',10,8,'ArrowDown');
 await place('settee',7,6);await place('clock',5,5);await place('portrait',7,4);await place('library',13,5);
 await place('plant',14,7);await place('table',7,8);await place('bed',15,5);
 await a.waitForTimeout(750);
 await a.locator('#view').screenshot({path:fileURLToPath(new URL('./lighting-preview.png',import.meta.url))});
 console.log('Standing lamp, neon, hearth, optional lightning and reduced motion passed');
 assert.deepEqual(errors,[]);
}finally{
 await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,'exit');
 fs.rmSync(temp,{recursive:true,force:true});
}




