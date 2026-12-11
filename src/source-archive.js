import fs from 'node:fs';
import path from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {verifyRecord} from './preservation.js';

// Resumable source interchange. Publication projections intentionally use other APIs.
export function exportSourceArchive(root){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'substrate.json'),'utf8'));
 const files=[];
 function visit(relative){
  const full=path.join(root,relative),stat=fs.lstatSync(full);
  if(stat.isSymbolicLink())throw new Error('Source archives do not follow symbolic links: '+relative);
  if(stat.isDirectory()){for(const name of fs.readdirSync(full).sort())visit(path.posix.join(relative,name));return;}
  const bytes=fs.readFileSync(full);
  if(relative.startsWith('nodes/')&&relative.endsWith('.json'))verifyRecord(JSON.parse(bytes));
  files.push({path:relative,encoding:'base64',content:bytes.toString('base64')});
 }
 for(const item of ['substrate.json','nodes','relationships.json','assets'])if(fs.existsSync(path.join(root,item)))visit(item);
 return gzipSync(JSON.stringify({kind:'xananode.substrate',archive_version:'0.1.0',media_type:'application/vnd.xananode.substrate+json+gzip',manifest,scope:'authoring-source-v1: substrate.json, nodes, relationships.json, assets',files}));
}
export function importSourceArchive(bytes,destination){
 if(fs.existsSync(destination))throw new Error('Import destination must not exist; existing work is never replaced.');
 const archive=JSON.parse(gunzipSync(bytes,{maxOutputLength:256*1024*1024}));
 if(archive.kind!=='xananode.substrate'||!Array.isArray(archive.files))throw new Error('Invalid source archive.');
 const seen=new Set(),records=new Set();
 const files=archive.files.map(f=>{
  const name=String(f.path||'');
  if(!name||name.includes('\\')||name.includes(':')||name.startsWith('/')||name.split('/').some(x=>!x||x==='.'||x==='..'||/[. ]$/.test(x)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x))||seen.has(name.toLowerCase())||f.encoding!=='base64')throw new Error('Unsafe or duplicate archive path: '+name);
  seen.add(name.toLowerCase());const data=Buffer.from(f.content,'base64');
  if(name.startsWith('nodes/')&&name.endsWith('.json')){const n=JSON.parse(data);verifyRecord(n);const id=n.protocol_id||n.id;if(!id||records.has(id))throw new Error('Missing or duplicate node identity');records.add(id);}
  return {name,data};
 });
 if(!seen.has('substrate.json'))throw new Error('Missing substrate manifest.');
 // All validation precedes creation. Exclusive creation prevents accidental replacement.
 fs.mkdirSync(destination,{recursive:false});
 for(const {name,data} of files){const full=path.join(destination,name);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,data,{flag:'wx'});}
 return {nodes:records.size,files:files.length};
}
