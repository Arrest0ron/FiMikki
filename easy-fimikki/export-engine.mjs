// Export the local fork without changing its index, refs or working files.
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {writeFileSync} from 'node:fs';

const cwd=fileURLToPath(new URL('./engine/',import.meta.url));
const args=['-c','safe.directory='+cwd.replaceAll('\\','/').replace(/\/$/,'')];
const git=(...command)=>execFileSync('git',[...args,...command],{cwd});
const base='9aa9a4bca1683ce430cd1fb1353f8b852994d3cb';
if(git('rev-parse','HEAD').toString().trim()!==base)throw Error('Check the documented engine revision before exporting.');
const chunks=[git('diff','--no-ext-diff','--binary',base,'--')];
for(const name of git('ls-files','--others','--exclude-standard','-z').toString().split('\0').filter(Boolean)){
  if(name!=='src/workshop.inc')throw Error('Review new engine file before exporting: '+name);
  const result=spawnSync('git',[...args,'diff','--no-index','--binary','--','/dev/null',name],{cwd});
  if(result.status!==1)throw Error(result.stderr.toString());
  chunks.push(result.stdout);
}
const patch=Buffer.concat(chunks);
execFileSync('git',[...args,'apply','--reverse','--check','-'],{cwd,input:patch});
writeFileSync(new URL('./engine.patch',import.meta.url),patch);
