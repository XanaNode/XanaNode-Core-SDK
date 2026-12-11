import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {normalizeRelationship,nodeToProtocolRecord} from '../src/graph.js';
import {sealRecord,verifyRecord,assertRecordWrite,createProposal,createDecision} from '../src/preservation.js';
import {exportSourceArchive,importSourceArchive} from '../src/source-archive.js';
import {writeJson} from '../src/io.js';
test('unknown relationship metadata survives repeated normalization without mutation',()=>{
 const raw={id:'a:rel/1',source:'a:person/1',target:'b:person/2',type:'related_to','vendor:unknown':{array:[null,false,0,{'未来':'yes'}]},custom_flag:false};const before=structuredClone(raw);
 const result=normalizeRelationship(normalizeRelationship(raw));assert.deepEqual(result['vendor:unknown'],raw['vendor:unknown']);assert.equal(result.custom_flag,false);assert.deepEqual(raw,before);
 const projected=nodeToProtocolRecord({protocolId:'a:person/1',data:{type:'person'},body:'text'},[result]);assert.deepEqual(projected.relationships[0]['vendor:unknown'],raw['vendor:unknown']);
});
test('historical mutation, removing protection, and deletion fail; identical writes pass',()=>{
 const n=sealRecord({protocol_id:'a:concept/1',type:'concept',title:'First',body:'original'});assertRecordWrite(n,structuredClone(n));assert.throws(()=>assertRecordWrite(n,{protocol_id:n.protocol_id,body:'changed'}),/cannot/);assert.throws(()=>assertRecordWrite(n,null),/cannot/);assert.throws(()=>verifyRecord({...n,body:'changed'}),/integrity/);
});
test('decisions retain AI origin and require human review',()=>{
 const p=createProposal({namespace:'a',source:'a:concept/1',body:'alternative',actor:{id:'a:agent/model',kind:'ai'}});const d=createDecision({namespace:'a',proposal:p,outcome:'rejected',reviewer:{id:'a:person/reviewer',kind:'human'},reason:'Not appropriate'});assert.equal(p.contribution.agent.kind,'ai');assert.equal(d.proposal,p.protocol_id);assert.equal(d.outcome,'rejected');assert.throws(()=>createDecision({namespace:'a',proposal:p,outcome:'accepted',reviewer:{id:'ai',kind:'ai'}}));
});
test('native package preserves assets and rejects unsafe paths before creating destination',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xn-preserve-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const source=path.join(root,'source');writeJson(path.join(source,'substrate.json'),{namespace:'a'});writeJson(path.join(source,'nodes/a.json'),sealRecord({protocol_id:'a:concept/1',type:'concept',title:'A',body:'text'}));fs.mkdirSync(path.join(source,'assets'));fs.writeFileSync(path.join(source,'assets/test.bin'),Buffer.from([0,1,255]));
 const target=path.join(root,'fresh');importSourceArchive(exportSourceArchive(source),target);assert.deepEqual(fs.readFileSync(path.join(target,'assets/test.bin')),Buffer.from([0,1,255]));assert.throws(()=>writeJson(path.join(target,'nodes/a.json'),{protocol_id:'a:concept/1',body:'oops'}),/cannot/);
 for(const bad of ['../escape','C:/escape','/absolute','nodes/../escape']){const out=path.join(root,'bad');assert.throws(()=>importSourceArchive(gzipSync(JSON.stringify({kind:'xananode.substrate',files:[{path:bad,encoding:'base64',content:''}]})),out),/Unsafe/);assert(!fs.existsSync(out));}
});
