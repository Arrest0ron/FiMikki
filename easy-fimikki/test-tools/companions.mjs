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
 await click(a,'pin');await click(a,'invite');await b.locator('#requests button:first-child').click();
 await a.waitForFunction(()=>partyId&&companion()?.party===partyId);
 await click(a,'rally');await b.waitForFunction(()=>document.querySelector('.rally'));
 await click(b,'quickChat');await b.fill('#chat input','Meet at home');await b.press('#chat input','Enter');
 await a.waitForFunction(()=>$('history').textContent.includes('Meet at home'));
 await a.locator('[data-tab=world]').click();await click(a,'home');
 await a.waitForFunction(()=>map===8000&&self);
 await b.waitForFunction(()=>companion()?.map===8000);
 await click(b,'catchUp');await b.waitForFunction(()=>map===8000&&peers.size===1);
 await click(b,'follow');await b.waitForFunction(()=>following);
 const old=await a.evaluate(()=>myId);
 await a.evaluate(()=>socket.close());
 await b.waitForFunction(id=>following&&following!==id,old);
 console.log('Party marker, chat, regroup, leader reconnect passed');
 await b.evaluate(()=>socket.close());await b.waitForFunction(()=>ready&&following&&peers.size===1);
 await a.locator('[data-tab=world]').click();await a.fill('#mapId','2');await a.press('#mapId','Enter');
 await b.waitForFunction(()=>map===2&&peers.size===1);
 await b.selectOption('#channel','private');await a.close();await b.waitForFunction(()=>!peers.size);
 const c=await open();
 await b.waitForFunction(()=>peers.size===1);
 await b.fill('#chat input','private draft');await b.press('#chat input','Enter');
 assert.equal(await b.inputValue('#chat input'),'private draft');
 assert.equal(await c.locator('#history').textContent(),'');
 console.log('Follower reconnect, cross-map follow and private draft passed');
 assert.deepEqual(errors,[]);
}finally{
 await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,'exit');
 fs.rmSync(temp,{recursive:true,force:true});
}


