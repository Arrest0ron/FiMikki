'use strict';
let pinUid=0,partyId=null,recipient=0,followUid=0,rejoinUntil=0,marker=null;
function byUid(uid){return directory.find(p=>p.uid===uid&&p.id!==myId)}
function companion(){
 return byUid(pinUid)||(!pinUid&&byUid(followUid))||(!pinUid&&partyId&&directory.find(p=>p.id!==myId&&p.party===partyId));
}
function setupCompanions(){
 pinUid=Number(identity.easyPin)||0;
 $('who').onchange=()=>{
   recipient=directory.find(p=>p.id===+$('who').value)?.uid||0;
   updateCompass();
 };
 $('pin').onclick=()=>{
   pinUid=pinUid&&(!recipient||recipient===pinUid)?0:recipient;
   identity.easyPin=pinUid;
   updateCompass();back();
 };
 $('catchUp').onclick=()=>{
   const p=companion();if(!p)return;
   send({type:partyId&&p.party===partyId?'regroup':'summon',to:p.id,uid:p.uid});
   back();
 };
 $('rally').onclick=()=>{send({type:'rally'});back()};
 $('quickChat').onclick=()=>{
   tab('people');$('channel').value='party';$('chat').querySelector('input').focus();
 };
 $('game').addEventListener('load',()=>{
   $('game').contentDocument.addEventListener('keydown',e=>{
     if(e.key==='Enter'&&e.shiftKey&&partyId){
       e.preventDefault();e.stopImmediatePropagation();$('quickChat').click();
     }
   },true);
 });
}
function updateDirectory(m){
 const who=$('who');
 if(partyId!==m.party){marker=null;$('callout').hidden=true}
 partyId=m.party;
 directory=m.people;
 const others=directory.filter(p=>p.id!==myId);
 who.replaceChildren(...others.map(p=>new Option(p.name+' · '+(p.map?number(p.map):'Title'),p.id)));
 const selected=byUid(recipient);
 if(selected)who.value=selected.id;
 else if(recipient){
   who.add(new Option('Selected walker offline',''));who.value='';
 }else if(others.length)recipient=others[0].uid;
 if(following&&!directory.some(p=>p.id===following)){
   following=null;rejoinUntil=Date.now()+60000;
 }
 const leader=byUid(followUid);
 if(!following&&leader?.map&&map&&rejoinUntil>Date.now()){
   rejoinUntil=0;send({type:'follow',to:leader.id});
 }
 updateCompass();
}
function updateCompass(){
 if(rejoinUntil&&Date.now()>rejoinUntil)followUid=rejoinUntil=0;
 const p=companion(),paired=partyId&&p?.party===partyId;
 $('pin').textContent=pinUid&&(!recipient||recipient===pinUid)?'Unpin':'Pin walker';
 $('compass').hidden=!map||!(partyId||pinUid||followUid);
 $('catchUp').hidden=!p?.map;
 $('catchUp').textContent=paired?'Regroup':'Ask to visit';
 $('quickChat').hidden=$('rally').hidden=!partyId;
 const peer=peers.get(p?.id);
 let text=pinUid?'Pinned walker offline':'Waiting for party members';
 if(p){
   text=p.name+' · '+(p.map?placeTitle({map:p.map})+' '+number(p.map):'Title screen');
   if(p.map===map&&peer&&self&&!peer.hidden){
     const dx=peer.x-self.x,dy=peer.y-self.y;
     const arrow=['→','↘','↓','↙','←','↖','↑','↗'][(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%8];
     const distance=Math.round(Math.hypot(dx,dy));
     text=p.name+' · '+(distance?arrow+' '+distance+(distance===1?' tile':' tiles'):'Together');
   }
   if(following===p.id)text+=' · Following';
 }
 if($('bearing').textContent!==text)$('bearing').textContent=text;
}
function showRally(m){
 marker={...m,until:Date.now()+20000};
 const current=marker;
 const callout=$('callout');callout.hidden=false;
 callout.textContent=m.name+' · Meet here · '+number(m.map)+' ('+m.x+', '+m.y+')';
 if(byUid(m.uid))callout.append(button('Go to marker',()=>{
   send({type:'travel',target:m.map,tx:m.x,ty:m.y});back();
 }));
 setTimeout(()=>{if(marker===current){marker=null;callout.hidden=true}},20000);
}
