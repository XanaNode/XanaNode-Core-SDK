import {
  buildViewerSearchState,
  materializeViewerRelationships
} from "./viewer-engine.js";
import {
  buildSharedViewerGraphFrame,
  buildSharedViewerGraphScene,
  DEFAULT_VIEWER_GRAPH_VIEWPORT
} from "./viewer-graph.js";

export const SHARED_VIEWER_DEPTHS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]);

export function prepareSharedViewerNodes(nodes = [], options = {}) {
  const normalized = (Array.isArray(nodes) ? nodes : []).map((node) => {
    const id = sharedViewerNodeId(node);
    return {
      ...node,
      id: id || node?.id || "",
      // Preserve the pre-normalization id (e.g. a Hugo feed's local slug like
      // "card-001") so edge endpoints that reference nodes by local id still
      // resolve to the canonical protocol id during relationship materialization.
      local_id: node?.local_id || node?.id || "",
      ...(options.includeSource ? { source: node } : {})
    };
  });
  // Trail references must use the same identities as normalized graph nodes.
  // Resolve a short alias only when it is unambiguous across namespaces.
  const aliases = new Map();
  for (const node of normalized) {
    for (const key of [node.id, node.local_id, node.protocol_id, node.protocolId].filter(Boolean)) {
      if (!aliases.has(key)) aliases.set(key, node.id);
      else if (aliases.get(key) !== node.id) aliases.set(key, null);
    }
  }
  const ref = value => typeof value === "string" ? (aliases.get(value) || value) : value;
  const branch = value => ({ ...value, after: ref(value.after), choices: (value.choices || []).map(choice => ({ ...choice, nodes: (choice.nodes || []).map(ref) })) });
  for (const node of normalized) {
    for (const key of ["nodes", "trail_nodes"]) if (Array.isArray(node[key])) node[key] = node[key].map(ref);
    for (const key of ["branches", "trail_branches"]) if (Array.isArray(node[key])) node[key] = node[key].map(branch);
  }
  return options.hydratePrimaryMedia === false ? normalized : hydrateSharedPrimaryMediaNodes(normalized);
}

export function buildSharedViewerRuntimeGraphState(options = {}) {
  const nodes = options.preparedNodes
    ? (Array.isArray(options.nodes) ? options.nodes : [])
    : prepareSharedViewerNodes(options.nodes, {
      includeSource: Boolean(options.includeSource),
      hydratePrimaryMedia: options.hydratePrimaryMedia
    });
  const inputRelationships = Array.isArray(options.relationships)
    ? options.relationships
    : Array.isArray(options.edges)
      ? options.edges
      : [];
  const relationships = options.materializeRelationships === false
    ? inputRelationships
    : materializeViewerRelationships(nodes, inputRelationships, {
      normalizeId: options.normalizeId
    });
  const focusId = String(options.focusId || nodes[0]?.id || "").trim();
  const depth = normalizeSharedViewerDepth(options.depth ?? options.maxDepth);
  const presentation = buildSharedViewerGraphScene(nodes, relationships, {
    ...options,
    focusId,
    maxDepth: depth,
    exhaustive: options.exhaustive !== false,
    viewport: options.viewport || undefined
  });

  return {
    focusId,
    depth,
    nodes,
    relationships,
    presentation,
    visible: presentation.visible,
    graph: presentation.graph,
    viewport: presentation.viewport || DEFAULT_VIEWER_GRAPH_VIEWPORT,
    fitViewport: presentation.fitViewport || presentation.viewport || DEFAULT_VIEWER_GRAPH_VIEWPORT,
    frame: presentation.frame,
    markup: presentation.frame?.markup || ""
  };
}

export function buildSharedViewerProjectionState(options = {}) {
  const {
    controls = {},
    searchInput = "",
    searchLimit = 10,
    viewport,
    ...runtimeOptions
  } = options || {};
  const runtime = buildSharedViewerRuntimeGraphState(runtimeOptions);
  const frameViewport = viewport || runtime.viewport || runtime.fitViewport || DEFAULT_VIEWER_GRAPH_VIEWPORT;
  const frame = buildSharedViewerGraphFrame(runtime.graph, frameViewport, {
    ...runtimeOptions,
    ...options,
    viewport: frameViewport
  }) || runtime.frame || { markup: "" };
  const search = buildSharedViewerSearchState(runtime.nodes, searchInput, { limit: searchLimit });

  return {
    ...runtime,
    viewport: frameViewport,
    frame,
    markup: frame.markup || "",
    search,
    searchResults: search.results || [],
    controlsMarkup: buildSharedViewerControlsMarkup(controls),
    depthMarkup: buildSharedViewerDepthControlsMarkup(runtime.depth)
  };
}

export function buildSharedViewerSearchState(nodes = [], value = "", options = {}) {
  return buildViewerSearchState(nodes, value, options);
}

export function materializeSharedViewerRelationships(nodes = [], relationships = [], options = {}) {
  return materializeViewerRelationships(nodes, relationships, {
    normalizeId: options.normalizeId
  });
}

export function sharedViewerNodeId(node = {}) {
  return normalizeSharedViewerNodeRef(
    node?.protocolId
    || node?.protocol_id
    || node?.frontMatter?.protocol_id
    || node?.data?.protocol_id
    || node?.id
    || node?.slug
    || node?.title
    || ""
  );
}

export function normalizeSharedViewerNodeRef(value = "") {
  return String(value || "")
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/^nodes?\//i, "")
    .toLowerCase();
}

export function normalizeSharedViewerDepth(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1;
  return Math.max(1, Math.min(8, Math.round(numeric)));
}

function hydrateSharedPrimaryMediaNodes(nodes = []) {
  const byRef = new Map();
  for (const node of nodes) {
    for (const ref of [
      sharedViewerNodeId(node),
      node?.protocolId,
      node?.protocol_id,
      node?.frontMatter?.protocol_id,
      node?.data?.protocol_id,
      node?.id
    ].filter(Boolean)) {
      byRef.set(normalizeSharedViewerNodeRef(ref), node);
    }
  }

  const primaryMediaByNodeRef = new Map();
  for (const node of nodes) {
    const sourceRef = normalizeSharedViewerNodeRef(sharedViewerNodeId(node));
    const frontMatter = node?.frontMatter || node?.data || node || {};
    const relationshipLists = [
      frontMatter.relationships,
      node?.relationships
    ].filter(Array.isArray);
    for (const relationships of relationshipLists) {
      for (const relationship of relationships) {
        const type = relationship?.type || "";
        const targetRef = normalizeSharedViewerNodeRef(relationship?.target || relationship?.to || relationship?.node || "");
        if (!targetRef) continue;
        if (type === "has_primary_media" && sourceRef) {
          primaryMediaByNodeRef.set(sourceRef, targetRef);
        }
        if (type === "used_as_primary_media_for") {
          primaryMediaByNodeRef.set(targetRef, sourceRef);
        }
      }
    }
  }

  return nodes.map((node) => {
    const frontMatter = node?.frontMatter || node?.data || node || {};
    const nodeRef = normalizeSharedViewerNodeRef(sharedViewerNodeId(node));
    const primaryMediaRef = normalizeSharedViewerNodeRef(
      frontMatter.primary_media
      || frontMatter.primary_media_node?.protocol_id
      || frontMatter.primary_media_node?.id
      || primaryMediaByNodeRef.get(nodeRef)
      || ""
    );
    const resolvedMediaNode = primaryMediaRef ? byRef.get(primaryMediaRef) : null;
    if (!resolvedMediaNode) return node;
    const mediaMatter = resolvedMediaNode?.frontMatter || resolvedMediaNode?.data || resolvedMediaNode || {};
    const resolvedMediaFrontMatter = {
      ...mediaMatter,
      file: mediaMatter.file || mediaMatter.asset_path || mediaMatter.asset || ""
    };
    return {
      ...node,
      primary_media: primaryMediaRef,
      primary_media_node: resolvedMediaNode,
      frontMatter: {
        ...frontMatter,
        primary_media: primaryMediaRef,
        primary_media_node: resolvedMediaFrontMatter
      }
    };
  });
}

export function buildSharedViewerDepthControlsMarkup(depth = 1) {
  const currentDepth = normalizeSharedViewerDepth(depth);
  return `
    <div class="xana-depth-row" role="group" aria-label="Graph hop depth">
      ${SHARED_VIEWER_DEPTHS.map((candidate) => `
        <button type="button" data-depth="${candidate}" class="${candidate === currentDepth ? "active" : ""}">
          ${candidate} hop${candidate === 1 ? "" : "s"}
        </button>
      `).join("")}
    </div>
  `;
}

export function buildSharedViewerControlsMarkup(options = {}) {
  const tourActive = Boolean(options.tourActive);
  const settingsOpen = Boolean(options.settingsOpen);
  const toolsOpen = Boolean(options.toolsOpen);
  const filtersOpen = Boolean(options.filtersOpen);
  return `
    <div class="xana-controls-strip" aria-label="Graph projection controls">
      <button class="xana-ctrl-btn" type="button" data-zoom="out" aria-label="Zoom out" title="Zoom out">&#x2212;</button>
      <button class="xana-ctrl-btn" type="button" data-zoom="fit" aria-label="Fit graph" title="Fit graph">&#x25A1;</button>
      <button class="xana-ctrl-btn" type="button" data-zoom="in" aria-label="Zoom in" title="Zoom in">+</button>
      ${options.depth != null ? `<label class="xana-toolbar-select">Depth <select data-depth-select aria-label="Graph depth">${SHARED_VIEWER_DEPTHS.map(n=>`<option value="${n}" ${n === normalizeSharedViewerDepth(options.depth) ? "selected" : ""}>${n}</option>`).join("")}</select></label><label class="xana-toolbar-select">View <select data-view-option="viewerMode" aria-label="Viewer mode"><option value="map">Map</option><option value="tree">Tree</option></select></label>` : ""}
      <span class="xana-ctrl-sep"></span>
      <button class="xana-ctrl-btn${filtersOpen ? " active" : ""}" type="button" data-filter-toggle aria-label="Filter graph" title="Filter graph">&#x2261;</button>
      <button class="xana-ctrl-btn" type="button" data-path-open aria-label="Path explorer" title="Compare connective path">&#x2934;</button>
      <span class="xana-ctrl-sep"></span>
      <button class="xana-ctrl-btn${tourActive ? " active" : ""}" type="button" data-tour-toggle aria-label="${tourActive ? "Stop guided tour" : "Start guided tour"}" title="${tourActive ? "Stop guided tour" : "Start guided tour"}">${tourActive ? "&#x23F8;" : "&#x25B6;"}</button>
      <button class="xana-ctrl-btn${settingsOpen ? " active" : ""}" type="button" data-settings-toggle aria-label="Display and narration settings" title="Settings">&#9881;</button>
      <button class="xana-ctrl-btn${toolsOpen ? " active" : ""}" type="button" data-tools-toggle aria-label="Substrate tools" title="Substrate tools">&#x22EF;</button>
    </div>
  `;
}
