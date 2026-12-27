const cat=(...parts)=>Buffer.concat(parts);
function integer(n){
 const bytes=[n&127];while(n>>>=7)bytes.unshift(128|(n&127));return Buffer.from(bytes);
}
const field=(key,value)=>cat(integer(key),integer(value.length),value);
const record=(id,fields)=>cat(integer(id),...Object.entries(fields).map(([k,v])=>field(+k,typeof v==='number'?integer(v):Buffer.from(v))),integer(0));
function event(id,{x,y,kind}){
 const npc=kind==='npc';
 const text=Buffer.from(npc?'Meow!':'A chair built in Easy FiMikki.');
 const script=cat(integer(10110),integer(0),integer(text.length),text,integer(0),Buffer.alloc(4));
 const page=record(1,{2:[1,1,0,7,1,1,0],21:npc?'noraneko':Buffer.from('646F63746F725F959489AE88D68E71','hex'),22:0,23:npc?2:1,24:1,31:0,33:0,34:1,36:4,51:script.length,52:script});
 return record(id,{1:'EF '+kind,2:x,3:y,5:cat(integer(1),page)});
}
// Preserve original byte ranges, including unknown fields and unchanged event IDs.
export function inject(bytes,items){
 let p=0;
 function read(){
   let n=0;for(let i=0;i<5&&p<bytes.length;i++){const b=bytes[p++];n=n*128+(b&127);if(b<128)return n}
   throw Error('Invalid LMU integer');
 }
 function skip(){const size=read();p+=size;if(p>bytes.length)throw Error('Truncated LMU')}
 skip();
 while(p<bytes.length){
   const start=p,key=read();if(!key)break;
   if(key!==81){skip();continue}
   const size=read(),end=p+size,count=read(),first=p;
   let max=0;
   for(let i=0;i<count;i++){max=Math.max(max,read());while(read())skip()}
   if(p!==end||max+items.length>=10001)throw Error('Unsupported event list');
   const events=cat(integer(count+items.length),bytes.subarray(first,end),...items.map(item=>event(++max,item)));
   return cat(bytes.subarray(0,start),field(81,events),bytes.subarray(end));
 }
 throw Error('No event list');
}
