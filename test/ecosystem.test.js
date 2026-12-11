import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBundledCanonicalPack} from '../src/canonical-pack.js';
test('canonical ecosystem inventory preserves identities and explicit local status',()=>{
 const p=buildBundledCanonicalPack(),ids=new Set(p.nodes.map(n=>n.id));
 assert.equal(ids.size,p.nodes.length);
 const inventory=p.nodes.filter(n=>n.subtype==='ecosystem_component');assert.equal(inventory.length,18);
 assert.equal(inventory.find(n=>n.title==='XanaNode Workspace').local_availability,'present');
 assert.equal(inventory.find(n=>n.title==='XanaNode Scribe').implementation_status,'implemented');
 assert.equal(inventory.find(n=>n.title==='XanaNode DeepSeek').implementation_status,'experimental');
 assert.equal(inventory.find(n=>n.title==='Table 8 authoring substrate').ecosystem_category,'private_project');
 for(const e of p.relationships.filter(r=>r.id.includes(':rel/ecosystem-'))){assert(ids.has(e.source));assert(ids.has(e.target));}
 assert(ids.has('xananode.canonical:trail/ecosystem-inventory'));
});

