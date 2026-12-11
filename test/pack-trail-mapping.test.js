import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPackIngress} from '../src/packs.js';
test('namespace ingress maps trail steps and branch references without changing their owner or source',()=>{
 const input={pack:{namespace_mappings:[{from:'example',to:'site',scope:'relationships'}]},nodes:[{id:'lineage:trail/history',type:'trail',nodes:['example:person/a','lineage:person/b'],trail_branches:[{after:'example:person/a',choices:[{label:'Other',nodes:['example:person/c']}]}]}],relationships:[{source:'lineage:trail/history',target:'example:person/a'}]};
 const mapped=applyPackIngress(input);assert.equal(mapped.nodes[0].id,input.nodes[0].id);assert.deepEqual(mapped.nodes[0].nodes,['site:person/a','lineage:person/b']);assert.equal(mapped.nodes[0].trail_branches[0].after,'site:person/a');assert.equal(mapped.nodes[0].trail_branches[0].choices[0].nodes[0],'site:person/c');assert.equal(mapped.relationships[0].target,'site:person/a');assert.equal(input.nodes[0].nodes[0],'example:person/a');
});
