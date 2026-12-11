import fs from "node:fs";
import path from "node:path";
import { buildSubstrate } from "./build.js";
import { loadSubstratePack } from "./packs.js";
import { buildHopNeighborhood } from "./projection.js";
import {
  findViewerConnectivePaths,
  buildViewerPathStory,
  getViewerTrailNodeIds,
  getViewerTrailBranches,
  resolveViewerNodeSelection,
  searchViewerNodes
} from "./viewer-engine.js";

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function normalizeText(value) {
  return String(value || "").trim().toLowerCase();
}

function toSet(values) {
  if (!values) return null;
  const items = asArray(values)
    .flatMap((value) => String(value || "").split(","))
    .map((value) => value.trim())
    .filter(Boolean);
  return items.length ? new Set(items) : null;
}

function stripNodeContent(node = {}) {
  return {
    ...node,
    content: node.body || node.content || "",
    html: undefined
  };
}

function getNodeLocalRelationships(node = {}) {
  return asArray(node.relationships)
    .filter((relationship) => relationship && typeof relationship === "object")
    .map((relationship) => ({
      ...relationship,
      source: relationship.source || node.id,
      target: relationship.target || relationship.to || relationship.node || relationship.id,
      type: relationship.type || "related_to"
    }))
    .filter((relationship) => relationship.source && relationship.target);
}

function dedupeRelationships(relationships = []) {
  const seen = new Set();
  return relationships.filter((relationship, index) => {
    const key = relationship.id || `${relationship.source}::${relationship.type}::${relationship.target}::${index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getAllTraversalRelationships(substrate = {}) {
  return dedupeRelationships([
    ...(substrate.relationships || []),
    ...(substrate.protocolNodes || []).flatMap((node) => getNodeLocalRelationships(node))
  ]);
}

function normalizeQueryableSubstrate(substrate = {}, source = "") {
  const protocolNodes = Array.isArray(substrate.protocolNodes)
    ? substrate.protocolNodes
    : Array.isArray(substrate.nodes)
      ? substrate.nodes
      : [];
  const relationships = Array.isArray(substrate.relationships) ? substrate.relationships : [];
  const manifest = substrate.manifest || {};
  return {
    source,
    manifest,
    protocolNodes,
    relationships,
    validation: substrate.validation || null
  };
}

export async function loadQueryableSubstrate(source, options = {}) {
  if (source && typeof source === "object" && (Array.isArray(source.protocolNodes) || Array.isArray(source.nodes))) {
    return normalizeQueryableSubstrate(source, options.source || "");
  }

  const sourcePath = path.resolve(String(source || "."));
  const stat = fs.statSync(sourcePath);

  if (stat.isFile()) {
    const pack = loadSubstratePack(sourcePath, options);
    return normalizeQueryableSubstrate({
      manifest: pack.manifest,
      nodes: pack.nodes,
      relationships: pack.relationships,
      validation: { valid: pack.errors.length === 0, errors: pack.errors, warnings: pack.warnings }
    }, sourcePath);
  }

  try {
    const built = await buildSubstrate(sourcePath, options);
    return normalizeQueryableSubstrate(built, sourcePath);
  } catch (error) {
    const pack = loadSubstratePack(sourcePath, options);
    if (pack.nodes.length || pack.relationships.length || pack.manifest) {
      return normalizeQueryableSubstrate({
        manifest: pack.manifest,
        nodes: pack.nodes,
        relationships: pack.relationships,
        validation: { valid: pack.errors.length === 0, errors: pack.errors, warnings: pack.warnings }
      }, sourcePath);
    }
    throw error;
  }
}

export function createQueryIndexes(substrate = {}) {
  const nodeById = new Map();
  const relationshipsByNode = new Map();

  for (const node of substrate.protocolNodes || []) {
    const id = String(node.id || "").trim();
    if (!id) continue;
    nodeById.set(id, node);
    relationshipsByNode.set(id, { incoming: [], outgoing: [] });
  }

  for (const relationship of substrate.relationships || []) {
    if (!relationshipsByNode.has(relationship.source)) {
      relationshipsByNode.set(relationship.source, { incoming: [], outgoing: [] });
    }
    if (!relationshipsByNode.has(relationship.target)) {
      relationshipsByNode.set(relationship.target, { incoming: [], outgoing: [] });
    }
    relationshipsByNode.get(relationship.source).outgoing.push(relationship);
    relationshipsByNode.get(relationship.target).incoming.push(relationship);
  }

  return { nodeById, relationshipsByNode };
}

export function resolveQueryNode(substrate = {}, ref = "", options = {}) {
  const raw = String(ref || "").trim();
  if (!raw) return null;
  const { nodeById } = createQueryIndexes(substrate);
  if (nodeById.has(raw)) return nodeById.get(raw);

  const normalized = normalizeText(raw);
  const exact = (substrate.protocolNodes || []).find((node) => {
    if (normalizeText(node.id) === normalized) return true;
    if (normalizeText(node.title) === normalized) return true;
    return asArray(node.aliases).some((alias) => normalizeText(alias) === normalized);
  });
  if (exact) return exact;

  if (options.fuzzy !== false) {
    const search = searchViewerNodes(substrate.protocolNodes || [], raw, { limit: 1 });
    return search.results?.[0]?.node || resolveViewerNodeSelection(raw, substrate.protocolNodes || []);
  }
  return null;
}

function nodeFilterFromRequest(request = {}) {
  const typeSet = toSet(request.node_types || request.enabledTypes || request.types);
  return (node) => {
    if (!typeSet) return true;
    return typeSet.has(String(node.type || "").trim());
  };
}

function edgeFilterFromRequest(request = {}) {
  const relationshipTypeSet = toSet(request.relationship_types || request.enabledRelationshipTypes || request.relationship_types_filter);
  return (edge) => {
    if (!relationshipTypeSet) return true;
    return relationshipTypeSet.has(String(edge.type || "").trim());
  };
}

function queryNeighborhood(substrate, request) {
  const focus = resolveQueryNode(substrate, request.node || request.focus || request.id, request);
  const warnings = [];
  if (!focus) {
    warnings.push({ kind: "node_not_found", ref: request.node || request.focus || request.id || "" });
    return { nodes: [], relationships: [], paths: [], warnings, focus: null };
  }

  const traversalRelationships = getAllTraversalRelationships(substrate);
  const visible = buildHopNeighborhood(substrate.protocolNodes, traversalRelationships, {
    focusId: focus.id,
    maxDepth: Number(request.max_depth || request.hops || 1),
    exhaustive: request.exhaustive !== false,
    nodeFilter: nodeFilterFromRequest(request),
    edgeFilter: edgeFilterFromRequest(request)
  });

  return {
    focus,
    nodes: visible.nodes.map(stripNodeContent),
    relationships: dedupeRelationships([
      ...visible.edges,
      ...getNodeLocalRelationships(focus)
    ]),
    paths: [],
    warnings,
    meta: {
      distances: visible.distances
    }
  };
}

function queryPath(substrate, request) {
  const fromNode = resolveQueryNode(substrate, request.from, request);
  const toNode = resolveQueryNode(substrate, request.to, request);
  const warnings = [];
  if (!fromNode) warnings.push({ kind: "node_not_found", role: "from", ref: request.from || "" });
  if (!toNode) warnings.push({ kind: "node_not_found", role: "to", ref: request.to || "" });
  if (!fromNode || !toNode) {
    return { nodes: [], relationships: [], paths: [], warnings, explanations: [] };
  }

  const filteredRelationships = getAllTraversalRelationships(substrate).filter(edgeFilterFromRequest(request));
  const paths = findViewerConnectivePaths(filteredRelationships, fromNode.id, toNode.id, {
    allowReverse: request.allow_reverse !== false,
    maxDepth: Number(request.max_depth || request.hops || 6),
    maxPaths: Number(request.max_paths || 6)
  });
  const nodeById = new Map((substrate.protocolNodes || []).map((node) => [node.id, node]));
  const nodeIds = new Set([fromNode.id, toNode.id]);
  const relationshipIds = new Set();
  const explanations = [];

  for (const pathResult of paths) {
    pathResult.nodes.forEach((id) => nodeIds.add(id));
    pathResult.hops.forEach((hop) => {
      if (hop.edge?.id) relationshipIds.add(hop.edge.id);
    });
    explanations.push({
      story: buildViewerPathStory(pathResult, nodeById),
      hop_count: pathResult.hops.length
    });
  }

  return {
    from: fromNode,
    to: toNode,
    nodes: [...nodeIds].map((id) => nodeById.get(id)).filter(Boolean).map(stripNodeContent),
    relationships: (substrate.relationships || []).filter((relationship) => relationshipIds.has(relationship.id)),
    paths: paths.map((pathResult, index) => ({
      id: `path-${index + 1}`,
      node_ids: pathResult.nodes,
      hops: pathResult.hops.map((hop) => ({
        source: hop.fromId,
        target: hop.toId,
        relationship_id: hop.edge?.id || "",
        relationship_type: hop.edge?.type || "related_to",
        reversed: Boolean(hop.reversed)
      })),
      story: buildViewerPathStory(pathResult, nodeById)
    })),
    warnings,
    explanations
  };
}

function traceProvenance(substrate, request) {
  const focus = resolveQueryNode(substrate, request.node || request.focus || request.id, request);
  const warnings = [];
  if (!focus) {
    warnings.push({ kind: "node_not_found", ref: request.node || request.focus || request.id || "" });
    return { nodes: [], relationships: [], paths: [], warnings };
  }

  const traversalRelationships = getAllTraversalRelationships(substrate);
  const { nodeById } = createQueryIndexes(substrate);
  const relationshipsByNode = createQueryIndexes({
    protocolNodes: substrate.protocolNodes,
    relationships: traversalRelationships
  }).relationshipsByNode;
  const direction = String(request.direction || request.mode || "upstream").toLowerCase();
  const maxDepth = Math.max(1, Number(request.max_depth || request.hops || 3));
  const relationshipTypeSet = toSet(request.relationship_types || request.types);
  const includeDirections = direction === "both"
    ? ["incoming", "outgoing"]
    : direction === "downstream"
      ? ["outgoing"]
      : ["incoming"];

  const queue = [{ id: focus.id, depth: 0 }];
  const seen = new Set([focus.id]);
  const nodeIds = new Set([focus.id]);
  const relationshipIds = new Set();

  while (queue.length) {
    const current = queue.shift();
    if (current.depth >= maxDepth) continue;
    const adjacency = relationshipsByNode.get(current.id) || { incoming: [], outgoing: [] };
    for (const bucket of includeDirections) {
      for (const relationship of adjacency[bucket] || []) {
        if (relationshipTypeSet && !relationshipTypeSet.has(String(relationship.type || "").trim())) continue;
        relationshipIds.add(relationship.id);
        const nextId = bucket === "incoming" ? relationship.source : relationship.target;
        if (!seen.has(nextId)) {
          seen.add(nextId);
          nodeIds.add(nextId);
          queue.push({ id: nextId, depth: current.depth + 1 });
        }
      }
    }
  }

  return {
    focus,
    nodes: [...nodeIds].map((id) => nodeById.get(id)).filter(Boolean).map(stripNodeContent),
    relationships: traversalRelationships.filter((relationship, index) => relationshipIds.has(relationship.id || `${relationship.source}-${relationship.type}-${relationship.target}-${index}`)),
    paths: [],
    warnings
  };
}

function queryTrail(substrate, request) {
  const trail = resolveQueryNode(substrate, request.node || request.trail || request.id, request);
  const warnings = [];
  if (!trail) {
    warnings.push({ kind: "node_not_found", ref: request.node || request.trail || request.id || "" });
    return { nodes: [], relationships: [], paths: [], warnings };
  }
  if (trail.type !== "trail") {
    warnings.push({ kind: "node_is_not_trail", node: trail.id, type: trail.type });
  }

  const traversalRelationships = getAllTraversalRelationships(substrate);
  const nodeIds = getViewerTrailNodeIds(trail, {
    allEdges: traversalRelationships,
    nodeIds: new Set((substrate.protocolNodes || []).map((node) => node.id))
  });
  const branches = getViewerTrailBranches(trail, {
    allEdges: traversalRelationships,
    nodeIds: new Set((substrate.protocolNodes || []).map((node) => node.id))
  });
  const nodeById = new Map((substrate.protocolNodes || []).map((node) => [node.id, node]));
  const fallbackSequence = !nodeIds.length
    ? getNodeLocalRelationships(trail)
      .filter((relationship) => relationship.type === "starts_with" || relationship.type === "continues_to")
      .map((relationship) => relationship.target)
    : [];
  const sequence = nodeIds.length ? nodeIds : fallbackSequence;

  return {
    focus: trail,
    trail: {
      id: trail.id,
      title: trail.title,
      sequence,
      branches
    },
    nodes: [trail, ...sequence.map((id) => nodeById.get(id)).filter(Boolean)].map(stripNodeContent),
    relationships: traversalRelationships.filter((relationship) => (
      relationship.source === trail.id
      || relationship.type === "continues_to"
      || relationship.type === "starts_with"
    )),
    paths: [],
    warnings
  };
}

function queryNodeLookup(substrate, request) {
  const node = resolveQueryNode(substrate, request.node || request.id || request.ref || request.title, request);
  const warnings = [];
  if (!node) {
    warnings.push({ kind: "node_not_found", ref: request.node || request.id || request.ref || request.title || "" });
    return { nodes: [], relationships: [], paths: [], warnings };
  }
  const related = (substrate.relationships || []).filter((relationship) => relationship.source === node.id || relationship.target === node.id);
  return {
    focus: node,
    nodes: [stripNodeContent(node)],
    relationships: related,
    paths: [],
    warnings
  };
}

export function executeSubstrateQuery(substrate, request = {}, options = {}) {
  const queryKind = String(request.query_kind || request.kind || "node_lookup").trim();
  const normalized = normalizeQueryableSubstrate(substrate, options.source || "");
  const handlers = {
    node_lookup: queryNodeLookup,
    neighborhood: queryNeighborhood,
    path: queryPath,
    provenance: traceProvenance,
    trail: queryTrail
  };
  const handler = handlers[queryKind];
  if (!handler) {
    return {
      query_kind: queryKind,
      substrates: [normalized.manifest?.namespace].filter(Boolean),
      nodes: [],
      relationships: [],
      paths: [],
      warnings: [{ kind: "unknown_query_kind", query_kind: queryKind }],
      meta: {
        implementation: "xananode-core",
        query_contract: "xnp-0013-draft"
      }
    };
  }

  const result = handler(normalized, request, options);
  return {
    query_kind: queryKind,
    request,
    substrates: [normalized.manifest?.namespace].filter(Boolean),
    nodes: result.nodes || [],
    relationships: result.relationships || [],
    paths: result.paths || [],
    trail: result.trail,
    focus: result.focus ? stripNodeContent(result.focus) : null,
    explanations: result.explanations || [],
    warnings: [
      ...(normalized.validation?.warnings || []),
      ...(result.warnings || [])
    ],
    meta: {
      implementation: "xananode-core",
      query_contract: "xnp-0013-draft",
      source: normalized.source || "",
      counts: {
        nodes: normalized.protocolNodes.length,
        relationships: normalized.relationships.length
      },
      ...(result.meta || {})
    }
  };
}

export async function querySubstrate(source, request = {}, options = {}) {
  const substrate = await loadQueryableSubstrate(source, options);
  return executeSubstrateQuery(substrate, request, { ...options, source: substrate.source });
}
