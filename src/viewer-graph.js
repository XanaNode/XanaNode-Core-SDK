import {
  fitViewerGraphViewport,
  normalizeViewerCanvasSize,
  resolveViewerNodeMediaSrc
} from "./browser.js";
import {
  buildViewerGraphFrame,
  buildViewerGraphPresentationState,
  DEFAULT_VIEWER_GRAPH_FIT_OPTIONS,
  DEFAULT_VIEWER_GRAPH_VIEWPORT,
  DEFAULT_VIEWER_LOGICAL_CANVAS_SIZE,
  measureViewerCanvasSize
} from "./viewer-shell.js";

export const SHARED_VIEWER_GRAPH_SURFACE_CLASS = "graph-surface";
export const SHARED_VIEWER_GRAPH_CAPTION_CLASS = "xana-graph-caption";
export const SHARED_VIEWER_GRAPH_VIEWPORT_INSETS = Object.freeze({
  left: 0,
  right: 0,
  top: 0,
  bottom: 0
});
export const SHARED_VIEWER_GRAPH_LAYOUT_CANVAS_SIZE = Object.freeze({
  width: DEFAULT_VIEWER_LOGICAL_CANVAS_SIZE.width,
  height: DEFAULT_VIEWER_LOGICAL_CANVAS_SIZE.height
});

export function sharedViewerGraphInsets() {
  return { ...SHARED_VIEWER_GRAPH_VIEWPORT_INSETS };
}

export function fitSharedViewerGraphViewport(nodes = [], canvasSize = {}, options = {}) {
  const size = normalizeViewerCanvasSize(
    options.fitCanvasSize || options.layoutCanvasSize || SHARED_VIEWER_GRAPH_LAYOUT_CANVAS_SIZE
  );
  return fitViewerGraphViewport(sortSharedViewerNodes(nodes), {
    width: size.width,
    height: size.height,
    padding: Number(options.padding || DEFAULT_VIEWER_GRAPH_FIT_OPTIONS.padding),
    maxScale: Number(options.maxScale || DEFAULT_VIEWER_GRAPH_FIT_OPTIONS.maxScale),
    minScale: Number(options.minScale || DEFAULT_VIEWER_GRAPH_FIT_OPTIONS.minScale),
    viewportPaddingLeft: 0,
    viewportPaddingRight: 0,
    viewportPaddingTop: 0,
    viewportPaddingBottom: 0
  });
}

export function buildSharedViewerGraphScene(allNodes = [], allEdges = [], options = {}) {
  const layoutCanvasSize = normalizeViewerCanvasSize(
    options.layoutCanvasSize || SHARED_VIEWER_GRAPH_LAYOUT_CANVAS_SIZE
  );
  const nodes = sortSharedViewerNodes(allNodes);
  const edges = sortSharedViewerEdges(allEdges);
  const presentation = buildViewerGraphPresentationState(nodes, edges, {
    ...options,
    canvasSize: layoutCanvasSize,
    viewportPaddingLeft: 0,
    viewportPaddingRight: 0,
    viewportPaddingTop: 0,
    viewportPaddingBottom: 0,
    surfaceClass: options.surfaceClass || SHARED_VIEWER_GRAPH_SURFACE_CLASS,
    captionClass: options.captionClass || SHARED_VIEWER_GRAPH_CAPTION_CLASS,
    labelForEdge: sharedViewerGraphEdgeLabel,
    mediaSrcForNode: sharedViewerGraphMediaResolver(options),
    iconSrcForNode: options.iconSrcForNode,
    maxRenderedEdgesPerHub: options.maxRenderedEdgesPerHub
  });
  const fitViewport = presentation.viewport || DEFAULT_VIEWER_GRAPH_VIEWPORT;
  const viewport = options.viewport || fitViewport;
  const frame = buildViewerGraphFrame(presentation.graph, viewport, {
    ...options,
    width: layoutCanvasSize.width,
    height: layoutCanvasSize.height,
    surfaceClass: options.surfaceClass || SHARED_VIEWER_GRAPH_SURFACE_CLASS,
    captionClass: options.captionClass || SHARED_VIEWER_GRAPH_CAPTION_CLASS,
    labelForEdge: sharedViewerGraphEdgeLabel,
    mediaSrcForNode: sharedViewerGraphMediaResolver(options),
    iconSrcForNode: options.iconSrcForNode
  });
  return {
    ...presentation,
    viewport,
    fitViewport,
    frame,
    canvasSize: layoutCanvasSize,
    layoutCanvasSize
  };
}

export function buildSharedViewerGraphFrame(graphModel = {}, viewport = DEFAULT_VIEWER_GRAPH_VIEWPORT, options = {}) {
  const canvasSize = normalizeViewerCanvasSize({
    width: options.width || graphModel.width || SHARED_VIEWER_GRAPH_LAYOUT_CANVAS_SIZE.width,
    height: options.height || graphModel.height || SHARED_VIEWER_GRAPH_LAYOUT_CANVAS_SIZE.height
  });
  return buildViewerGraphFrame(graphModel, viewport, {
    ...options,
    width: canvasSize.width,
    height: canvasSize.height,
    surfaceClass: options.surfaceClass || SHARED_VIEWER_GRAPH_SURFACE_CLASS,
    captionClass: options.captionClass || SHARED_VIEWER_GRAPH_CAPTION_CLASS,
    labelForEdge: sharedViewerGraphEdgeLabel,
    mediaSrcForNode: sharedViewerGraphMediaResolver(options),
    iconSrcForNode: options.iconSrcForNode
  });
}

export function resolveSharedViewerGraphMediaSrc(node, options = {}) {
  return resolveViewerNodeMediaSrc(node, normalizeSharedViewerGraphAssetOptions(options));
}

export function sortSharedViewerNodes(nodes = []) {
  return [...(Array.isArray(nodes) ? nodes : [])].sort((a, b) => {
    const left = sharedNodeSortKey(a);
    const right = sharedNodeSortKey(b);
    return left.localeCompare(right);
  });
}

export {
  DEFAULT_VIEWER_GRAPH_VIEWPORT,
  DEFAULT_VIEWER_LOGICAL_CANVAS_SIZE,
  measureViewerCanvasSize
};

export function sortSharedViewerEdges(edges = []) {
  return [...(Array.isArray(edges) ? edges : [])].sort((a, b) => {
    const left = sharedEdgeSortKey(a);
    const right = sharedEdgeSortKey(b);
    return left.localeCompare(right);
  });
}

function sharedNodeSortKey(node) {
  return [
    node?.id,
    node?.protocolId,
    node?.key,
    node?.type,
    node?.title
  ].filter(Boolean).map(String).join("|").toLowerCase();
}

function sharedEdgeSortKey(edge) {
  return [
    edge?.source,
    edge?.sourceId,
    edge?.from,
    edge?.target,
    edge?.targetId,
    edge?.to,
    edge?.type,
    edge?.id,
    edge?.key
  ].filter(Boolean).map(String).join("|").toLowerCase();
}

function sharedViewerGraphMediaResolver(options = {}) {
  const mediaOptions = normalizeSharedViewerGraphAssetOptions(options.assetResolverOptions || options);
  return (node) => resolveViewerNodeMediaSrc(node, mediaOptions);
}

function normalizeSharedViewerGraphAssetOptions(options = {}) {
  return {
    normalizeSiteAssetUrl: options.normalizeSiteAssetUrl,
    workspaceRoot: options.workspaceRoot,
    sourcePackRoot: options.sourcePackRoot,
    toFileHref: options.toFileHref,
    resolveRelativeWorkspaceAssets: options.resolveRelativeWorkspaceAssets
  };
}

function sharedViewerGraphEdgeLabel(edge = {}) {
  return edge.label || humanizeSharedViewerGraphToken(edge.type || "related_to");
}

function humanizeSharedViewerGraphToken(value = "") {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

// A browsable spanning tree, not a claim that the substrate is hierarchical.
// Each record appears once; additional relationships remain explicit cross-links.
export function buildSharedViewerTreeMarkup(nodes = [], edges = [], options = {}) {
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const root = byId.get(options.focusId) || nodes[0];
  if (!root) return '<p>No matching connections.</p>';
  const adjacent = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    const source = typeof edge.source === "object" ? edge.source.id : edge.source;
    const target = typeof edge.target === "object" ? edge.target.id : edge.target;
    if (!byId.has(source) || !byId.has(target)) continue;
    adjacent.get(source).push({id: target, label: `→ ${edge.label || edge.type || "related"}`});
    if (source !== target) adjacent.get(target).push({id: source, label: `← ${edge.label || edge.type || "related"}`});
  }
  for (const entries of adjacent.values()) entries.sort((a,b) => String(byId.get(a.id).title || a.id).localeCompare(String(byId.get(b.id).title || b.id), undefined, {numeric:true}));
  const children = new Map(nodes.map(node => [node.id, []]));
  const parent = new Map([[root.id, null]]), queue = [root.id];
  for (let i=0; i<queue.length; i++) for (const entry of adjacent.get(queue[i])) {
    if (parent.has(entry.id)) continue;
    parent.set(entry.id, queue[i]); children.get(queue[i]).push(entry); queue.push(entry.id);
  }
  const button = id => {
    const node = byId.get(id);
    const src = resolveSharedViewerGraphMediaSrc(node, options.assetResolverOptions || options) || options.iconSrcForNode?.(node) || "";
    return `<button type="button" data-tree-node="${esc(id)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ''}<span>${esc(node.title || id)}</span><small>${esc(node.type || "node")}</small></button>`;
  };
  const branch = (id, label="", depth=0) => {
    const kids = children.get(id);
    const extra = adjacent.get(id).filter(entry => parent.get(entry.id) !== id && parent.get(id) !== entry.id);
    return `<li><details ${depth === 0 ? "open" : ""}><summary><span>${esc(label.replaceAll("_", " "))}</span> ${esc(byId.get(id).title || id)} <small>(${kids.length} branches)</small></summary>${button(id)}${extra.length ? `<details class="xana-tree-crosslinks"><summary>${extra.length} other connections</summary><ul>${extra.map(entry=>`<li>${esc(entry.label.replaceAll("_", " "))} ${button(entry.id)}</li>`).join("")}</ul></details>` : ""}${kids.length ? `<ul>${kids.map(entry=>branch(entry.id,entry.label,depth+1)).join("")}</ul>` : ""}</details></li>`;
  };
  return `<ul class="xana-tree">${branch(root.id)}</ul>`;
}
