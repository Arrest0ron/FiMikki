import { execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../',import.meta.url));
let busy = false;
let rows: [number,string][] | undefined;
export async function library(action:'list'|'preview'|'import'|'network'|'plan',ids:number[]=[],progress?:(index:number,total:number,id:number)=>void) {
  if (action==='list' && rows) return rows;
  if (!Array.isArray(ids) || ids.length>8 || ids.some((id,i)=>!Number.isSafeInteger(id) || id<(i===1 && (action==='plan' || action==='network') ? 0 : 1)))
    throw Error('Invalid map selection');
  const batch=action==='plan' || action==='network';
  const writing=action==='import' || action==='network';
  if (writing && busy) throw Error('An import is already running');
  if (writing) busy = true;
  try {
    const args = ['tools/maps.mjs',action,...ids.map(String)];
    if (process.env.FIMIKKI_MAP_SOURCE) args.push('--source',process.env.FIMIKKI_MAP_SOURCE);
    const task = promisify(execFile)(process.execPath,args,
      {cwd:root,windowsHide:true,timeout:batch ? 0 : action==='preview' ? 270000 : 140000,maxBuffer:batch ? 32*1024*1024 : 4*1024*1024});
    if (progress && task.child.stderr) {
      createInterface({input:task.child.stderr}).on('line',line=>{
        const match=/^Progress (\d+) (\d+) (\d+)$/.exec(line);
        if (match) progress(Number(match[1]),Number(match[2]),Number(match[3]));
      });
    }
    const {stdout}=await task;
    if (action==='import') return;
    if (action==='list') return rows = JSON.parse(stdout);
    return JSON.parse(stdout);
  } catch (error) {
    const failure = error as {stderr?:string; killed?:boolean};
    const reason = failure.stderr?.match(/Map error: (.+)/)?.[1];
    throw Error(reason || (failure.killed ? 'Map conversion timed out' : 'Could not read the local map project'));
  } finally { if (writing) busy = false; }
}
