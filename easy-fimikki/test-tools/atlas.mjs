import {chromium} from 'playwright-core';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'easy-play-'));
function launch(){const server=spawn(process.execPath,['server.mjs','--online'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...process.env,EASY_PORT:'5195',EASY_HOST:'127.0.0.1',EASY_DB:path.join(temp,'test.db')}});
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
   await p.goto('http://127.0.0.1:5195/');
   await p.waitForFunction(()=>window.easy&&room&&self?.x===10,null,{timeout:20000});
   return p;
 }
 const key=async(p,k)=>{await p.frameLocator('iframe').locator('canvas').focus();await p.keyboard.press(k,{delay:75});await p.waitForTimeout(360)};
 const click=(p,id)=>p.locator('#'+id).click();
 const a=await open();
 const waitForPhoto=async id=>{
   await a.waitForTimeout(2100);
   console.log('Photo',id,await a.evaluate(id=>[map,photos.get(id)?.length,self,atlasUid,$('game').contentDocument.querySelector('canvas').width],id));
 };
 await key(a,'ArrowRight');await waitForPhoto(2);
 await a.locator('[data-tab=world]').click();await click(a,'home');
 await a.waitForFunction(()=>map===8000&&self?.x===10);
 await waitForPhoto(8000);
 await a.locator('[data-tab=world]').click();await a.fill('#mapId','10');await a.press('#mapId','Enter');
 await a.waitForFunction(()=>map===10&&self);
 await waitForPhoto(10);
 await click(a,'places');
 await a.locator('#gallery [data-room="8000"]').click();
 await a.fill('#placeName','Reading nook');await a.press('#placeName','Enter');
 await a.waitForFunction(()=>journal.visits.some(v=>v.label==='Reading nook'));
 await a.getByText('☆ Save place',{exact:true}).click();
 await a.waitForFunction(()=>journal.visits.some(v=>v.star));
 await click(a,'fitPlaces');await a.waitForTimeout(500);
 await a.screenshot({path:fileURLToPath(new URL('./atlas-preview.png',import.meta.url))});
 assert.ok(await a.evaluate(()=>photos.size===3));await click(a,'favorites');assert.equal(await a.locator('#gallery button').count(),1);
 await click(a,'returnHere');await a.waitForFunction(()=>map===8000&&self);
 await a.waitForTimeout(800);
 await a.reload();await a.waitForFunction(()=>map===8000&&self);
 await a.waitForFunction(()=>journal?.visits[0].map===8000);
 assert.equal(await a.evaluate(()=>journal.visits[1].map),10);
 await click(a,'places');
 await a.waitForFunction(()=>photos.has(10));
 await a.fill('#findPlace','bedroom');
 await a.locator('#gallery [data-room="2"]').click();
 await click(a,'returnHere');await a.waitForFunction(()=>map===2&&self?.x===11);
 await click(a,'previous');await a.waitForFunction(()=>map===8000&&self);
 console.log('Back button returned to house');
 console.log('Returned to saved spot',await a.evaluate(()=>[self,journal.jumps]));
 assert.deepEqual(errors,[]);
}finally{
 await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,'exit');
 fs.rmSync(temp,{recursive:true,force:true});
}




