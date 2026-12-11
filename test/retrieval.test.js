import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEvidenceIndex,retrieveEvidence} from '../src/retrieval.js';
const source=(id,text)=>({id,type:'source',title:id,body:text});
const graph={nodes:[source('s1','Mara works at Northstar. Northstar develops project Zephyr.'),source('s2','The release code is violet.'),source('s3','Mara needs an access card.'),{id:'n1',type:'person',title:'Mara',source_fragment:'Mara works at Northstar.'},{id:'n2',type:'project',title:'Zephyr',source_fragment:'The release code is violet.'}],relationships:[{id:'p1',source:'n1',target:'s1',type:'derived_from'},{id:'p2',source:'n2',target:'s2',type:'derived_from'},{id:'r1',source:'n1',target:'n2',type:'works_on',review_status:'accepted'}]};
test('graph recovers a neighbor with no lexical overlap and flat uses the same index',()=>{
 const index=buildEvidenceIndex(graph),flat=retrieveEvidence(index,'Mara',{mode:'flat',k:2}),linked=retrieveEvidence(index,'Mara',{mode:'graph',k:2});
 assert(!flat.passages.some(p=>p.source_id==='s2'));assert(linked.passages.some(p=>p.source_id==='s2'));
 assert(linked.traversals.some(t=>t.relationships.includes('r1')));
 assert.equal(index.records.length,graph.nodes.length+graph.relationships.length);
});
test('duplicates do not fill context, source diversity and metadata preserved',()=>{
 const g=structuredClone(graph);for(let i=0;i<100;i++){g.nodes.push({id:'dupe'+i,type:'concept',title:'Mara',source_fragment:'Mara works at Northstar.',custom:{uncertain:true}});g.relationships.push({id:'dp'+i,source:'dupe'+i,target:'s1',type:'derived_from'});}
 const index=buildEvidenceIndex(g),r=retrieveEvidence(index,'Mara',{mode:'flat',k:3});
 assert.equal(new Set(r.passages.map(p=>p.text)).size,r.passages.length);assert(r.passages.some(p=>p.source_id==='s3'));
 assert(index.records.find(n=>n.id==='dupe0').custom.uncertain);
});
test('full rendered context including headers obeys the supplied tokenizer',()=>{
 const index=buildEvidenceIndex(graph),r=retrieveEvidence(index,'Mara',{maxTokens:100,countTokens:s=>s.length});assert.equal(r.budget.used,r.context.length);assert(r.context.length<=100);
 const empty=retrieveEvidence(index,'Mara',{maxTokens:1});assert.equal(empty.context,'');
 assert.throws(()=>retrieveEvidence(index,'Mara',{hops:9}));
});
test('unreviewed links require opt-in; rejected links never traverse',()=>{
 const g=structuredClone(graph);g.relationships.at(-1).review_status='pending';let index=buildEvidenceIndex(g);
 assert(!retrieveEvidence(index,'Mara',{k:2}).passages.some(p=>p.source_id==='s2'));
 assert(retrieveEvidence(index,'Mara',{k:2,includeUnreviewed:true}).passages.some(p=>p.source_id==='s2'));
 g.relationships.at(-1).review_status='rejected';index=buildEvidenceIndex(g);
 assert(!retrieveEvidence(index,'Mara',{k:2,includeUnreviewed:true}).passages.some(p=>p.source_id==='s2'));
});
test('unscoped repeated quotations do not invent cross-source provenance',()=>{
 const g={nodes:[source('s1','The status is pending.'),source('s2','The status is pending.'),{id:'unclear',type:'concept',title:'Status',source_fragment:'The status is pending.'}],relationships:[]};
 const index=buildEvidenceIndex(g);assert(!index.evidence.has('unclear'));
});
