import {executeSubstrateQuery} from './query.js';

const byteCount = s => Buffer.byteLength(s,'utf8');
const render = ps => ps.map(p=>`[${p.id}] ${p.title}\n${p.text}`).join('\n\n');
const idOf = n => n.id || n.protocol_id;
const textOf = n => String(n.body ?? n.content ?? '');
const normalize = s => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const tokens = s => normalize(s).match(/[\p{L}\p{N}]+/gu) || [];
const stop = new Set('a an and are as at be by for from how in is it of on or that the this to was were what when where which who with'.split(' '));
const terms = s => tokens(s).filter(t=>!stop.has(t));

function lexicalIndex(items, render) {
  const counts=items.map(item=>{const m=new Map();for(const t of terms(render(item)))m.set(t,(m.get(t)||0)+1);return m;});
  const df=new Map(),lengths=counts.map(m=>[...m.values()].reduce((a,b)=>a+b,0));
  for(const m of counts)for(const t of m.keys())df.set(t,(df.get(t)||0)+1);
  const avg=lengths.reduce((a,b)=>a+b,0)/Math.max(1,items.length);
  return query=>counts.map((m,i)=>{let score=0;for(const t of new Set(terms(query))){const f=m.get(t)||0;if(!f)continue;const d=df.get(t)||0;score+=Math.log(1+(items.length-d+0.5)/(d+0.5))*f*2.5/(f+1.5*(0.25+0.75*lengths[i]/(avg||1)));}return {item:items[i],score};}).filter(r=>r.score>0).sort((a,b)=>b.score-a.score);
}
function pieces(text,maximum) {
  const out=[];let start=0;
  while(start<text.length){let end=Math.min(start+maximum,text.length);if(end<text.length){const cut=text.lastIndexOf(' ',end);if(cut>start+maximum/2)end=cut;}out.push({text:text.slice(start,end),start,end});start=end;}
  return out;
}

/** Source evidence is separate from the searchable record index. No record metadata
 * is discarded: flat and graph modes share records; only traversal differs. */
export function buildEvidenceIndex(substrate, {maxPassageChars=800}={}) {
  if(!Number.isInteger(maxPassageChars)||maxPassageChars<100)throw Error('Invalid passage size');
  const nodes=(substrate.protocolNodes||substrate.nodes||[]).map(n=>({...n,id:idOf(n)}));
  const relationships=substrate.relationships||[];
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const parents=new Map();
  for(const r of relationships)if(r.type==='derived_from' && byId.has(r.target)){if(!parents.has(r.source))parents.set(r.source,[]);parents.get(r.source).push(r.target);}
  function sourceFor(id,seen=new Set()) {
    if(seen.has(id))return null;seen.add(id);const n=byId.get(id);if(!n)return null;
    if(n.type==='source' && !n.id.endsWith(':source/dataset'))return n.id;
    // Explicit parent relation takes precedence over a transport-snapshot selector.
    for(const p of parents.get(id)||[]){const source=sourceFor(p,seen);if(source)return source;}
    if(n.source_node)return sourceFor(n.source_node,seen);
    return null;
  }
  const fragments=nodes.filter(n=>n.type==='fragment'&&textOf(n).trim());
  const covered=new Set(fragments.map(n=>sourceFor(n.id)).filter(Boolean));
  const bases=[...fragments,...nodes.filter(n=>n.type==='source'&&!n.id.endsWith(':source/dataset')&&!covered.has(n.id)&&textOf(n).trim())];
  const passages=[],byKey=new Map(),evidence=new Map();
  const attach=(record,id)=>{if(!evidence.has(record))evidence.set(record,new Set());evidence.get(record).add(id);};
  for(const n of bases){const sourceId=sourceFor(n.id)||n.id;for(const part of pieces(textOf(n),maxPassageChars)){
    const key=sourceId+'\0'+normalize(part.text);let p=byKey.get(key);
    if(!p){p={id:`${n.id}#evidence-${part.start}`,source_id:sourceId,record_ids:[],title:n.title||byId.get(sourceId)?.title||'',text:part.text,start:part.start,end:part.end};passages.push(p);byKey.set(key,p);}
    p.record_ids.push(n.id);attach(n.id,p.id);attach(sourceId,p.id);
  }}
  const normalizedPassages=new Map(passages.map(p=>[p.id,normalize(p.text)]));
  const passagesBySource=new Map();
  for(const p of passages){if(!passagesBySource.has(p.source_id))passagesBySource.set(p.source_id,[]);passagesBySource.get(p.source_id).push(p);}
  // Match quoted evidence within its originating source, never by names alone.
  for(const n of nodes){if(evidence.has(n.id))continue;const source=sourceFor(n.id);const quote=n.source_fragment||n.extraction_evidence?.evidenceText||n.metadata?.augment?.evidence?.evidenceText||textOf(n);if(!quote)continue;
    const normalizedQuote=normalize(quote);
    const matches=(source?(passagesBySource.get(source)||[]):passages).filter(p=>normalizedPassages.get(p.id).includes(normalizedQuote)||normalizedQuote.includes(normalizedPassages.get(p.id)));
    if(!source && new Set(matches.map(p=>p.source_id)).size>1)continue;
    for(const p of matches)attach(n.id,p.id);
  }
  for(const r of relationships){for(const endpoint of [r.source,r.target])for(const id of evidence.get(endpoint)||[])attach(r.id,id);}
  const records=[...nodes,...relationships];
  const passageSearch=lexicalIndex(passages,p=>p.title+'\n'+p.text);
  const recordSearch=lexicalIndex(records,r=>JSON.stringify(r));
  return {substrate:{...substrate,nodes,protocolNodes:nodes},passages,records,evidence,byId,passageSearch,recordSearch};
}

/** Traverse first, then select diverse source evidence. Graph-only neighbors may
 * enter the result even when they have zero query-token overlap. */
export function retrieveEvidence(index,query,{mode='graph',k=5,hops=1,seedCount=3,maxPerSource=2,maxTokens=2048,countTokens=byteCount,includeUnreviewed=false,includeUncertainIdentity=false}={}) {
  if(!['flat','graph'].includes(mode)||!Number.isInteger(k)||k<1||!Number.isInteger(hops)||hops<1||hops>3||maxPerSource<1||maxTokens<1)throw Error('Invalid retrieval options');
  const direct=index.passageSearch(query), recordHits=index.recordSearch(query).filter(r=>(r.item.review_status||r.item.metadata?.augment?.review_status)!=='rejected'), scores=new Map(),reasons=new Map();
  const add=(id,score,reason)=>{scores.set(id,(scores.get(id)||0)+score);if(!reasons.has(id))reasons.set(id,[]);reasons.get(id).push(reason);};
  direct.forEach((r,i)=>add(r.item.id,1/(60+i+1),'source_match'));
  // Record descriptions help locate evidence, without copying JSON into prose context.
  for(const [i,r] of recordHits.slice(0,20).entries())for(const id of index.evidence.get(idOf(r.item))||[])add(id,0.25/(61+i),'record_match');
  const traversals=[], relatedRecords=new Set();
  if(mode==='graph'){
    const seeds=recordHits.filter(r=>index.byId.has(idOf(r.item))&&!['source','fragment'].includes(r.item.type)).slice(0,seedCount);
    const allowed=index.substrate.relationships.filter(r=>{
      if(r.type==='derived_from'||r.type==='mentions')return false;
      // An approved uncertainty is not a confirmed identity. Never promote it implicitly.
      if(['possible_match','disputed_identity'].includes(r.type)&&!includeUncertainIdentity)return false;
      if(r.metadata?.augment?.identity_review && r.metadata.augment.review_status!=='accepted')return false;
      const meta=r.metadata?.augment||{};
      const status=r.review_status||meta.review_status||meta.reviewStatus;
      if(status==='rejected')return false;
      const pending=status!=='accepted'&&(status==='pending'||status==='needs_review'||meta.extraction_evidence?.needsReview||meta.evidence?.needsReview||r.evidence?.needsReview);
      return includeUnreviewed||!pending;
    });
    for(const [rank,seed] of seeds.entries()){
      const id=idOf(seed.item), result=executeSubstrateQuery({...index.substrate,relationships:allowed,protocolNodes:index.substrate.protocolNodes.map(n=>({...n,relationships:[]}))},{kind:'neighborhood',node:id,hops});
      traversals.push({seed:id,nodes:result.nodes.map(idOf),relationships:result.relationships.map(idOf)});
      for(const n of result.nodes)if(idOf(n)!==id){relatedRecords.add(idOf(n));for(const pid of index.evidence.get(idOf(n))||[])add(pid,0.6/(61+rank),'graph_neighbor');}
      for(const r of result.relationships)relatedRecords.add(idOf(r));
    }
  }
  const ranked=index.passages.filter(p=>scores.has(p.id)).sort((a,b)=>scores.get(b.id)-scores.get(a.id));
  const selected=[],counts=new Map(),seen=new Set();let used=0;
  const cost=p=>countTokens(render([...selected,p]));
  function take(p,relax=false){if(!p||selected.length>=k||seen.has(normalize(p.text))||(!relax&&(counts.get(p.source_id)||0)>=maxPerSource))return false;const n=cost(p);if(!Number.isFinite(n)||n<0)throw Error('Invalid tokenizer result');if(n>maxTokens)return false;used=n;counts.set(p.source_id,(counts.get(p.source_id)||0)+1);seen.add(normalize(p.text));selected.push({...p,score:scores.get(p.id),reasons:reasons.get(p.id)});return true;}
  // Retain the strongest direct evidence, leaving room for explicit graph links.
  for(const r of direct.slice(0,Math.ceil(k/2)))take(r.item);
  if(mode==='graph')for(const p of ranked.filter(p=>reasons.get(p.id)?.includes('graph_neighbor')))if(take(p))break;
  for(const p of ranked)take(p);
  for(const p of ranked)take(p,true);
  const selectedIds=new Set(selected.map(p=>p.id));
  const selectedRecords=index.records.filter(r=>[...(index.evidence.get(idOf(r))||[])].some(id=>selectedIds.has(id))||relatedRecords.has(idOf(r)));
  return {context:render(selected),passages:selected,records:selectedRecords,traversals,budget:{used,limit:maxTokens,unit:countTokens===byteCount?'UTF-8 bytes (conservative token bound)':'tokens',scope:'context only; records and traversals are audit metadata'},mode};
}
