import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSharedViewerNodes} from '../src/viewer-runtime.js';
import {startViewerPlaybackSessionForNode,pickNextViewerTrailNode,searchViewerNodes} from '../src/viewer-engine.js';
test('importance cannot create a lexical search match',()=>assert.equal(searchViewerNodes([{id:'x',title:'Known',importance:100}],'qzxnotaword987').results.length,0));
test('Hugo local trail and branch references survive protocol ID normalization',()=>{
 const raw=[{id:'trail',protocol_id:'test:trail/main',type:'trail',trail_nodes:['one','two'],trail_branches:[{after:'two',choices:[{label:'Alternate',nodes:['three']}]}]},...['one','two','three'].map(id=>({id,protocol_id:`test:concept/${id}`,type:'concept'}))];
 const nodes=prepareSharedViewerNodes(raw);const session=startViewerPlaybackSessionForNode(nodes[0],nodes,{nodeIds:new Set(nodes.map(n=>n.id))});
 assert.deepEqual(session.activeTrail.nodes,['test:concept/one','test:concept/two']);
 assert.equal(pickNextViewerTrailNode(session.activeTrail,'test:concept/two').branch.after,'test:concept/two');
 assert.equal(session.activeTrail.branches[0].choices[0].nodes[0],'test:concept/three');
 assert.equal(raw[0].trail_nodes[0],'one','normalization must not mutate source');
});
