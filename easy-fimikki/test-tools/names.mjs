import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'easy-play-'));
const server=spawn(process.execPath,['server.mjs','--online'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...process.env,EASY_PORT:'5199',EASY_HOST:'127.0.0.1',EASY_DB:path.join(temp,'test.db')}});
server.stderr.pipe(process.stderr);
let browser;
const errors=[];
try{
 await once(server.stdout,'data',{signal:AbortSignal.timeout(8000)});
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--autoplay-policy=no-user-gesture-required']});
 const start=Date.now();
 async function open(){
   const p=await browser.newPage({viewport:{width:1250,height:840}});
   p.setDefaultTimeout(7500);
   
   p.on('response',r=>{if(r.status()>=400)console.log(r.status(),r.url())});
   p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)});
   p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,200))});
   await p.goto('http://127.0.0.1:5199/');
   await p.waitForFunction(()=>window.easy&&room&&self?.x===10,null,{timeout:20000});
   return p;
 }
 const [a,b]=await Promise.all([open(),open()]);
 const state=p=>p.evaluate(()=>[map,self,peers.size,localPose?.sprite,document.getElementById('notice').textContent]);
 const key=async(p,k)=>{await p.frameLocator('iframe').locator('canvas').focus();await p.keyboard.press(k,{delay:75});await p.waitForTimeout(360)};
 const click=(p,id)=>p.locator('#'+id).click();
 await a.waitForFunction(()=>peers.size===1);
 const id=await a.evaluate(()=>myId);
 for(const p of [a,b]){
   await p.waitForFunction(id=>nameTags.has(id),id);
   await p.evaluate(id=>{
     window.tag=nameTags.get(id);window.positions=new Set();
     new MutationObserver(()=>window.positions.add(tag.style.left)).observe(tag,{attributes:true});
   },id);
 }
 await key(a,'ArrowRight');await b.waitForTimeout(500);
 for(const p of [a,b]){
   const result=await p.evaluate(id=>[tag===nameTags.get(id),[...window.positions]],id);
   console.log(p===a?'Local':'Remote',result);
   assert.ok(result[0]&&result[1].length>=4);
 }
 await a.fill('#chat input','Hello');await a.press('#chat input','Enter');
 await b.waitForFunction(()=>tag.textContent.includes('Hello'));
 assert.ok(await b.evaluate(()=>tag.textContent.includes('\n')));
 await key(a,'ArrowLeft');
 assert.ok(await b.evaluate(id=>tag===nameTags.get(id),id));
 assert.deepEqual(errors,[]);
}finally{
 await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,'exit');
 fs.rmSync(temp,{recursive:true,force:true});
}




