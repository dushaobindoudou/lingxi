// Explicit, local-only installation of a compatible user-provided pack.
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { join,dirname } from 'node:path';
import { homedir } from 'node:os';
const manifest=JSON.parse(readFileSync(new URL('../apps/lingxi/src-tauri/src/kitten-pack.json',import.meta.url)));
const source=process.argv[2];
if (!source) throw Error('Pass the local model pack directory');
const dir=join(homedir(),'Library/Application Support/com.dushaobin.lingxi-desktop/kitten-v2');
const checked=Object.entries(manifest).map(([name,hash])=>{
  const bytes=readFileSync(join(source,name));
  if (createHash('sha256').update(bytes).digest('hex')!==hash) throw Error('Incompatible file '+name);
  return [name,bytes];
});
const stage=dir+'.new-'+Date.now();
for(const [name,bytes] of checked){
  const file=join(stage,name);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,bytes);
}
if(existsSync(dir)) renameSync(dir,dir+'.bak-'+Date.now());
renameSync(stage,dir);
console.log('Verified and installed',checked.length,'files in',dir);
