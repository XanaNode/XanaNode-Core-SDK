import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => JSON.stringify(k)+':'+canonicalJson(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
export function recordDigest(record) {
  const { preservation, file, ...payload } = record;
  return 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');
}
export function isProtectedRecord(record) {
  const role = record?.content_role || '';
  return record?.preservation?.immutable === true || role === 'prose' || role.endsWith('_revision') || ['editorial_record','proposal','decision'].includes(role);
}
export function verifyRecord(record) {
  if (record?.preservation?.digest && record.preservation.digest !== recordDigest(record)) {
    throw Object.assign(new Error('Historical record integrity check failed: '+(record.protocol_id || record.id)), {status:409});
  }
  return true;
}
export function sealRecord(record) {
  return {...record, preservation:{contract:'xananode.preservation@0.1.0', immutable:true, digest:recordDigest(record)}};
}
export function assertRecordWrite(previous, next) {
  if (!previous) { if(next) verifyRecord(next); return; }
  verifyRecord(previous);
  if (isProtectedRecord(previous) && !isDeepStrictEqual(previous, next)) {
    throw Object.assign(new Error('Preserved record cannot be overwritten or removed. Create a new revision instead.'), {status:409});
  }
  if(next) verifyRecord(next);
}
export function contribution(actor, activity='authoring') {
  if (!actor || typeof actor.id !== 'string' || !actor.id.trim() || !['human','ai','unknown'].includes(actor.kind)) throw new Error('Contributor identity and kind are required.');
  return {agent:structuredClone(actor), activity, recorded_at:new Date().toISOString()};
}
export function createProposal({namespace, source, body, actor, title='Proposed revision'}) {
  if (!namespace || !source || typeof body !== 'string') throw new Error('Proposal needs namespace, source and text.');
  const local_id='proposal-'+randomUUID();
  return sealRecord({local_id,protocol_id:`${namespace}:concept/${local_id}`,type:'concept',title,content_role:'proposal',body,source_passage:source,contribution:contribution(actor,'proposal'),relationships:[{id:`${namespace}:rel/${randomUUID()}`,type:'derived_from',target:source}]});
}
export function createDecision({namespace, proposal, outcome, reviewer, reason=''}) {
  verifyRecord(proposal);
  if (proposal.content_role !== 'proposal' || !['accepted','rejected'].includes(outcome) || reviewer?.kind !== 'human') throw new Error('Decision requires a proposal, accepted/rejected outcome and human reviewer.');
  const local_id='decision-'+randomUUID();
  return sealRecord({local_id,protocol_id:`${namespace}:revision/${local_id}`,type:'revision',title:`${outcome}: ${proposal.title}`,content_role:'decision',body:reason,outcome,proposal:proposal.protocol_id,contribution:contribution(reviewer,'review'),relationships:[{id:`${namespace}:rel/${randomUUID()}`,type:'cites',target:proposal.protocol_id}]});
}
