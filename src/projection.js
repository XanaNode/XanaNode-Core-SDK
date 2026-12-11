const DEFAULT_NODE_COLORS = {
  bg: "rgba(21, 25, 34, 0.96)",
  fg: "#e5edf7",
  outline: "rgba(255, 255, 255, 0.3)"
};

const DEFAULT_RELATIONSHIP_STYLE = {
  color: "rgba(85, 214, 190, 0.72)",
  inverse_color: "rgba(85, 214, 190, 0.72)",
  line_style: "solid",
  inverse_line_style: "dashed"
};

export function createProjectionRegistry({ nodeTypes = [], relationshipTypes = [] } = {}) {
  return {
    nodeTypesByType: Object.fromEntries(nodeTypes.map((definition) => [definition.type, definition])),
    relationshipTypesByType: Object.fromEntries(relationshipTypes.map((definition) => [definition.type, definition]))
  };
}

export function nodeProjectionStyle(node, registry = {}) {
  const frontMatter = node?.frontMatter || node?.data || node || {};
  const primaryType = frontMatter.type || node?.type;
  const subtype = frontMatter.subtype || node?.subtype || "";
  const primaryDefinition = registry.nodeTypesByType?.[primaryType] || {};
  const types = [
    primaryType,
    ...(Array.isArray(frontMatter.facets) ? frontMatter.facets : [])
  ].filter(Boolean);
  const colorRecords = types
    .map((type) => registry.nodeTypesByType?.[type]?.color || {})
    .filter(Boolean);
  const fills = unique(colorRecords.map((color) => color.bg || color.fill).filter(Boolean));
  const outlines = unique(colorRecords.map((color) => color.outline || color.stroke).filter(Boolean));
  const primaryColor = primaryDefinition.color || {};
  const projection = primaryDefinition.projection || {};
  return {
    type: primaryType || "node",
    fills: fills.length ? fills : [DEFAULT_NODE_COLORS.bg],
    outline: outlines[0] || DEFAULT_NODE_COLORS.outline,
    text: primaryColor.fg || DEFAULT_NODE_COLORS.fg,
    projection: {
      icon: projection.icon || primaryType || "node",
      iconLabel: projection.icon_label || fallbackIconLabel(primaryDefinition.label || primaryType || "node"),
      assetPath: projection.asset_path || (primaryType ? `assets/projection/node-types/${primaryType}.svg` : ""),
      subtypeAssetPath: subtype && projection.subtype_asset_path_template
        ? projection.subtype_asset_path_template.replaceAll("{type}", primaryType || "node").replaceAll("{subtype}", subtype)
        : ""
    }
  };
}

export function relationshipProjectionStyle(type, registry = {}) {
  const definition = registry.relationshipTypesByType?.[type] || {};
  const lineStyle = definition.line_style || DEFAULT_RELATIONSHIP_STYLE.line_style;
  return {
    type: type || "related_to",
    color: definition.color || DEFAULT_RELATIONSHIP_STYLE.color,
    inverseColor: definition.inverse_color || DEFAULT_RELATIONSHIP_STYLE.inverse_color,
    lineStyle,
    inverseLineStyle: definition.inverse_line_style || DEFAULT_RELATIONSHIP_STYLE.inverse_line_style,
    dash: lineStyleToDash(lineStyle),
    strokeWidth: lineStyle === "double" ? 3.2 : 2.4
  };
}

export function lineStyleToDash(style = "solid") {
  if (style === "dashed") return "8 6";
  if (style === "dotted") return "2 6";
  if (style === "double") return "12 3 2 3";
  return "";
}

export function buildGraphProjection(nodes = [], relationships = [], options = {}) {
  const current = options.current || nodes[0] || null;
  const registry = options.registry || {};
  const maxNodes = options.maxNodes || 18;
  const maxEdges = options.maxEdges || 40;
  const graphNodes = current && !nodes.some((node) => nodeKey(node) === nodeKey(current))
    ? [current, ...nodes]
    : nodes;
  const byRef = new Map();
  for (const node of graphNodes) {
    for (const ref of nodeRefs(node)) byRef.set(ref, node);
  }

  const currentRef = primaryNodeRef(current);
  const rawEdges = [];
  for (const relationship of relationships) {
    const sourceRef = normalizeNodeRef(relationship.source);
    const targetRef = normalizeNodeRef(relationship.target || relationship.to || relationship.node || relationship.id);
    const source = byRef.get(sourceRef);
    const target = byRef.get(targetRef);
    if (!sourceRef || !targetRef || !source || !target) continue;
    rawEdges.push({ sourceRef, targetRef, source, target, type: relationship.type || "related_to" });
  }
  const enrichedEdges = enrichProjectionEdges(graphNodes, rawEdges.map((edge) => ({
    source: edge.sourceRef,
    target: edge.targetRef,
    type: edge.type
  })));

  const visibleRefs = new Set();
  if (currentRef) visibleRefs.add(currentRef);
  for (const edge of enrichedEdges) {
    if (edge.source === currentRef) visibleRefs.add(edge.target);
    if (edge.target === currentRef) visibleRefs.add(edge.source);
  }

  const hasCurrentEdges = enrichedEdges.some((edge) => edge.source === currentRef || edge.target === currentRef);
  const useOverviewLayout = !currentRef || !hasCurrentEdges;
  let visibleNodes = [...visibleRefs].map((ref) => byRef.get(ref)).filter(Boolean);
  if (useOverviewLayout) {
    visibleNodes = graphNodes.slice(0, maxNodes);
  } else if (visibleNodes.length < Math.min(graphNodes.length, 8)) {
    const existing = new Set(visibleNodes.map((node) => nodeKey(node)));
    for (const node of graphNodes) {
      if (visibleNodes.length >= 8) break;
      if (!existing.has(nodeKey(node))) visibleNodes.push(node);
    }
  }
  visibleNodes = visibleNodes.slice(0, maxNodes);

  const selectedIndex = Math.max(0, visibleNodes.findIndex((node) => nodeRefs(node).some((ref) => ref === currentRef)));
  const arranged = useOverviewLayout
    ? arrangeOverviewNodes(visibleNodes, selectedIndex, registry)
    : arrangeNeighborhoodNodes(visibleNodes, selectedIndex, registry);

  const arrangedByRef = new Map();
  for (const node of arranged) {
    for (const ref of nodeRefs(node.source)) arrangedByRef.set(ref, node);
  }

  const edges = enrichedEdges
    .map((edge, index) => {
      const source = arrangedByRef.get(edge.source);
      const target = arrangedByRef.get(edge.target);
      if (!source || !target || source.key === target.key) return null;
      return {
        key: `${edge.source}-${edge.type}-${edge.target}-${index}`,
        source,
        target,
        type: edge.type,
        style: relationshipProjectionStyle(edge.type, registry)
      };
    })
    .filter(Boolean)
    .slice(0, maxEdges);

  assignParallelEdgeLanes(edges);
  assignFanEdgeCurvature(edges);

  return { nodes: arranged, edges, hasVisibleEdges: edges.length > 0 };
}

export function relationshipsFromProjectionNodes(nodes = []) {
  const byRef = new Map();
  for (const node of nodes) {
    for (const ref of nodeRefs(node)) byRef.set(ref, node);
  }
  const relationships = [];
  for (const node of nodes) {
    const source = primaryNodeRef(node);
    for (const relationship of nodeRelationships(node)) {
      const target = normalizeNodeRef(relationship.target || relationship.to || relationship.node || relationship.id);
      if (!source || !target || !byRef.has(source) || !byRef.has(target)) continue;
      relationships.push({ ...relationship, source, target, type: relationship.type || "related_to" });
    }
  }
  return relationships;
}

export function projectionEdgePath(edge, options = {}) {
  const geometry = projectionEdgeGeometry(edge, options);
  return `M ${geometry.sourceX} ${geometry.sourceY} Q ${geometry.controlX} ${geometry.controlY} ${geometry.targetX} ${geometry.targetY}`;
}

export function projectionEdgeArrowPoints(edge, size = 10, targetInset = 0) {
  const geometry = projectionEdgeGeometry(edge, { targetInset });
  const tangent = projectionQuadraticTangent(geometry, 0.96);
  const tangentDistance = Math.max(1, Math.hypot(tangent.x, tangent.y));
  const ux = tangent.x / tangentDistance;
  const uy = tangent.y / tangentDistance;
  const tipX = geometry.targetX;
  const tipY = geometry.targetY;
  const backtrack = Math.max(14, size * 1.8);
  const baseX = tipX - ux * backtrack;
  const baseY = tipY - uy * backtrack;
  const perpX = -uy;
  const perpY = ux;
  return [
    [tipX, tipY],
    [baseX - perpX * size, baseY - perpY * size],
    [baseX + perpX * size, baseY + perpY * size]
  ];
}

export function projectionEdgeLabelPoint(edge, options = {}) {
  return projectionQuadraticPoint(projectionEdgeGeometry(edge, options), 0.5);
}

export function projectionNodeHasMedia(node = {}) {
  const data = node.frontMatter || node.data || node;
  return Boolean(
    data.primary_media ||
    data.primary_media_node ||
    data.image ||
    data.icon ||
    data.thumbnail ||
    data.asset ||
    data.asset_path ||
    (data.media_type && (data.file || data.url || data.asset || data.asset_path)) ||
    (data.type === "media" && (data.file || data.url))
  );
}

export function escapeProjectionHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function graphNodeGradientId(node) {
  return `xana-node-gradient-${String(node?.id || node?.key || "node").replace(/[^a-z0-9_-]/gi, "-")}`;
}

export function graphEdgeMarkerId(edge) {
  return `xana-edge-marker-${String(edge?.key || edge?.type || "edge").replace(/[^a-z0-9_-]/gi, "-")}`;
}

export function humanizeProjectionLabel(value = "") {
  return String(value || "node")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function normalizeProjectionMediaSrc(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^(https?:|data:|blob:|file:)/i.test(raw)) return raw;
  return `/${raw.replace(/^\/+/, "")}`;
}

export function buildProjectionEdgeMarkup(edge, options = {}) {
  const targetInset = Math.max(22, Number(edge.target?.r || 24) + 8);
  const sourceInset = Math.max(12, Number(edge.source?.r || 24) + 3);
  const path = projectionEdgePath(edge, { sourceInset, targetInset });
  const arrow = projectionEdgeArrowPoints(edge, 11, targetInset).map(([x, y]) => `${x},${y}`).join(" ");
  const weight = Number(edge.style?.strokeWidth || 2.4);
  const opacity = Number(edge.opacity || 1);
  const arrowOpacity = Number(edge.arrowOpacity || opacity);
  return `
    <g class="graph-edge distance-${edge.distance || 1} ${edge.source.id === edge.target.id ? "self-edge" : ""}" data-edge-key="${escapeProjectionHtml(edge.key)}" data-edge-source="${escapeProjectionHtml(edge.source.id)}" data-edge-target="${escapeProjectionHtml(edge.target.id)}" style="--reveal-delay: ${Math.min(420, Number(edge.distance || 1) * 90)}ms; --graph-depth-opacity: ${opacity}">
      <path d="${path}" fill="none" stroke="${escapeProjectionHtml(edge.style.color)}" stroke-width="${weight}" stroke-dasharray="${escapeProjectionHtml(edge.style.dash || "")}" opacity="${opacity}"></path>
      <polygon points="${arrow}" fill="${escapeProjectionHtml(edge.style.color)}" opacity="${arrowOpacity}"></polygon>
    </g>
  `;
}

export function buildProjectionEdgeLabelMarkup(edge, options = {}) {
  if (options.edgeLabels === "none") return "";
  if (options.edgeLabels === "nearby" && Number(edge.distance || 1) > 1) return "";
  if (edge.showLabel === false && options.edgeLabels !== "all") return "";
  const targetInset = Math.max(22, Number(edge.target?.r || 24) + 8);
  const sourceInset = Math.max(12, Number(edge.source?.r || 24) + 3);
  const path = projectionEdgePath(edge, { sourceInset, targetInset });
  const opacity = Number(edge.opacity || 1);
  const labelForEdge = typeof options.labelForEdge === "function"
    ? options.labelForEdge
    : (candidate) => candidate.label || humanizeProjectionLabel(candidate.type || "related_to");
  const labelText = escapeProjectionHtml(labelForEdge(edge));
  const pm = path.match(/M\s*([\d.-]+)\s+([\d.-]+)\s+Q\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)/);
  if (!pm) return "";
  const [psx, psy, pcx, pcy, ptx, pty] = pm.slice(1).map(Number);
  const mx = (psx + 2 * pcx + ptx) / 4;
  const my = (psy + 2 * pcy + pty) / 4;
  return `<text class="graph-edge-label" data-edge-label data-label-for="${escapeProjectionHtml(edge.key)}" x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" opacity="${Math.min(1, opacity + 0.15)}">${labelText}</text>`;
}

export function buildProjectionNodeMarkup(node, options = {}) {
  const fill = node.style?.fills?.length > 1 ? `url(#${graphNodeGradientId(node)})` : escapeProjectionHtml(node.style?.fills?.[0] || "#55d6be");
  const radius = node.r || (node.selected ? 46 : 32);
  const mediaSrcValue = typeof options.mediaSrcForNode === "function"
    ? options.mediaSrcForNode(node)
    : (node.image || "");
  const mediaSrc = normalizeProjectionMediaSrc(mediaSrcValue);
  const hasMedia = Boolean(mediaSrc);
  const labelLines = wrapProjectionText(node.title || node.id || "Untitled", { maxCharsPerLine: node.selected ? 18 : 16 });
  const labelOpacity = Number(node.labelOpacity || 1);
  const nodeOpacity = Number(node.opacity || 1);
  const strokeOpacity = Number(node.strokeOpacity || nodeOpacity);
  const rawTypeLabel = node.type || "node";
  const rawSubtype = node.subtype || "";
  const chipText = rawSubtype ? `${rawTypeLabel} / ${rawSubtype}` : rawTypeLabel;
  const typeLabel = node.showType === false ? "" : escapeProjectionHtml(chipText);
  const longestLabelLine = Math.max(8, ...labelLines.map((line) => line.length));
  const labelWidth = Math.min(240, Math.max(72, longestLabelLine * 8 + 22));
  const labelHeight = Math.max(22, labelLines.length * 14 + 8);
  const typeWidth = Math.min(132, Math.max(44, String(chipText).length * 6.2 + 18));
  const labelY = -radius - labelHeight - 8;
  const typeY = radius + 4;
  const iconLabel = node.style?.projection?.iconLabel || rawTypeLabel.slice(0, 2).toUpperCase();
  const iconAssetValue = typeof options.iconSrcForNode === "function"
    ? options.iconSrcForNode(node)
    : (node.style?.projection?.assetPath || node.style?.projection?.subtypeAssetPath || "");
  const iconAssetSrc = normalizeProjectionMediaSrc(iconAssetValue);
  const imageRadius = Math.max(8, radius - 7);
  const clipId = `xana-node-clip-${String(node.id || node.key || "node").replace(/[^a-z0-9_-]/gi, "-")}`;
  const labelTextMarkup = labelLines.map((line, index) => `
    <tspan x="0" dy="${index === 0 ? 0 : 14}">${escapeProjectionHtml(line)}</tspan>
  `).join("");
  const labelMarkup = node.showLabel === false ? "" : `
    <g class="graph-node-title-chip graph-node-title-chip--top" opacity="${labelOpacity}">
      <rect x="${-labelWidth / 2}" y="${labelY}" width="${labelWidth}" height="${labelHeight}" rx="6"></rect>
      <text class="graph-node-title" text-anchor="middle" y="${labelY + 15}" fill="#f8fafc">${labelTextMarkup}</text>
    </g>
  `;
  const centerMarkup = hasMedia ? `
    <clipPath id="${clipId}">
      <circle r="${imageRadius}"></circle>
    </clipPath>
    <image class="graph-node-media" href="${escapeProjectionHtml(mediaSrc)}" x="${-imageRadius}" y="${-imageRadius}" width="${imageRadius * 2}" height="${imageRadius * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"></image>
  ` : iconAssetSrc ? `
    <image class="graph-node-type-media" href="${escapeProjectionHtml(iconAssetSrc)}" x="${-imageRadius}" y="${-imageRadius}" width="${imageRadius * 2}" height="${imageRadius * 2}" preserveAspectRatio="xMidYMid meet"></image>
  ` : `
    <text class="graph-node-icon" text-anchor="middle" dominant-baseline="central" y="0" style="font-size:${Math.max(12, Math.min(radius * 0.85, radius * 1.3 / Math.max(1, String(iconLabel).length)))}px" fill="${escapeProjectionHtml(node.style?.text || "#06131a")}">${escapeProjectionHtml(iconLabel)}</text>
  `;
  const typeMarkup = typeLabel ? `
    <g class="graph-type-badge" opacity="${Math.min(0.76, labelOpacity)}">
      <rect x="${-typeWidth / 2}" y="${typeY}" width="${typeWidth}" height="18" rx="9"></rect>
      <text class="graph-type" text-anchor="middle" y="${typeY + 13}" fill="#9ff7e8">${typeLabel}</text>
    </g>
  ` : "";
  const degreeCount = Number(node.degree || 0);
  const highDegreeMarkup = node.highDegree ? `
    <g class="graph-node-hub-badge" transform="translate(${radius - 6} ${-radius + 6})">
      <title>High-connectivity node${degreeCount ? ` (${degreeCount} links)` : ""} — some connections are hidden to protect performance.</title>
      <circle r="10" fill="#ffb347" stroke="#05070a" stroke-width="1.5"></circle>
      <text text-anchor="middle" y="4" fill="#05070a" font-size="12" font-weight="900">!</text>
    </g>
  ` : "";
  const selectedHaloMarkup = node.selected ? `
    <circle class="graph-node-focus-halo" r="${radius + 13}" fill="rgba(251, 133, 0, 0.2)" stroke="#fb8500" stroke-width="3" stroke-opacity="0.95"></circle>
    <circle class="graph-node-focus-halo graph-node-focus-halo--outer" r="${radius + 23}" fill="none" stroke="#8be9fd" stroke-width="2" stroke-opacity="0.72"></circle>
  ` : "";
  return `
    <g class="graph-node ${node.selected ? "selected" : ""}${node.highDegree ? " is-hub" : ""} distance-${node.distance || 0}" transform="translate(${node.x} ${node.y})" data-node-id="${escapeProjectionHtml(node.id)}" title="${escapeProjectionHtml(node.title || node.id || "Untitled")}" opacity="${nodeOpacity}" style="--reveal-delay: ${Math.min(560, Number(node.distance || 0) * 110)}ms; --graph-depth-opacity: ${nodeOpacity}">
      ${selectedHaloMarkup}
      <circle r="${radius}" fill="${fill}" stroke="${escapeProjectionHtml(node.style?.outline || "#ffffff")}" stroke-width="${node.selected ? 5 : 2.4}" stroke-opacity="${strokeOpacity}"></circle>
      <circle class="graph-node-type-ring" r="${radius - 2}" fill="none" stroke="${fill}" stroke-width="5" pointer-events="none"></circle>
      <circle class="graph-node-type-outline" r="${radius - 5}" fill="none" stroke="${escapeProjectionHtml(node.style?.outline || "#ffffff")}" stroke-width="1.5" pointer-events="none"></circle>
      ${centerMarkup}
      ${labelMarkup}
      ${typeMarkup}
      ${highDegreeMarkup}
    </g>
  `;
}

export function buildProjectionSceneMarkup(graphModel = {}, options = {}) {
  const nodes = Array.isArray(graphModel.nodes) ? graphModel.nodes : [];
  const edges = Array.isArray(graphModel.edges) ? graphModel.edges : [];
  const scopedEdges = options.edgeScope === "focus" && graphModel.focusId
    ? edges.filter(edge => edge.source?.id === graphModel.focusId || edge.target?.id === graphModel.focusId)
    : options.edgeScope === "paths"
      ? edges.filter(edge => Number(edge.source?.distance || 0) !== Number(edge.target?.distance || 0))
      : edges;
  const renderEdges = limitProjectionHubEdgesForRender(scopedEdges, options);
  const width = Math.max(420, Number(options.width || 900));
  const height = Math.max(420, Number(options.height || 620));
  const viewport = options.viewport || { x: 0, y: 0, scale: 1 };
  const stagedClass = options.stagedReveal ? " is-staged" : "";
  const caption = typeof options.caption === "string"
    ? options.caption
    : "";
  return {
    caption,
    markup: `
      <svg class="xana-graph-svg${stagedClass}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeProjectionHtml(options.ariaLabel || "XanaNode graph projection")}">
        <defs>
          ${nodes.filter((node) => node.style?.fills?.length > 1).map((node) => {
            const colors = node.style.fills;
            return `
              <linearGradient id="${graphNodeGradientId(node)}" gradientUnits="objectBoundingBox" x1="0%" y1="0%" x2="100%" y2="100%">
                ${colors.map((color, index) => `<stop offset="${Math.round((index / Math.max(1, colors.length - 1)) * 100)}%" stop-color="${escapeProjectionHtml(color)}"></stop>`).join("")}
              </linearGradient>
            `;
          }).join("")}
          ${renderEdges.map((edge) => `
            <marker id="${graphEdgeMarkerId(edge)}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="${escapeProjectionHtml(edge.style.color)}"></path>
            </marker>
          `).join("")}
        </defs>
        <rect class="${escapeProjectionHtml(options.surfaceClass || "graph-surface")}" x="0" y="0" width="${width}" height="${height}"></rect>
        <g class="graph-layer" transform="translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})">
          ${renderEdges.map((edge) => buildProjectionEdgeMarkup(edge, options)).join("")}
          ${nodes.map((node) => buildProjectionNodeMarkup(node, options)).join("")}
          <g class="graph-edge-labels-layer">${options.edgeLabels === "none" ? "" : renderEdges.map((edge) => buildProjectionEdgeLabelMarkup(edge, options)).join("")}</g>
        </g>
        <g class="graph-travel-layer">${options.travelMarkup || ""}</g>
      </svg>
    `
  };
}

function limitProjectionHubEdgesForRender(edges = [], options = {}) {
  const maxPerHub = Number(options.maxRenderedEdgesPerHub || Infinity);
  if (!Number.isFinite(maxPerHub) || maxPerHub <= 0 || edges.length <= maxPerHub) return edges;
  const incidentCounts = new Map();
  for (const edge of edges) {
    const sourceId = edge.source?.id ?? edge.source;
    const targetId = edge.target?.id ?? edge.target;
    incidentCounts.set(sourceId, (incidentCounts.get(sourceId) || 0) + 1);
    incidentCounts.set(targetId, (incidentCounts.get(targetId) || 0) + 1);
  }
  const visibleCounts = new Map();
  const sorted = edges.slice().sort((a, b) => {
    const selectedCompare = Number(Boolean(b.source?.selected || b.target?.selected)) - Number(Boolean(a.source?.selected || a.target?.selected));
    if (selectedCompare !== 0) return selectedCompare;
    const distanceCompare = Number(a.distance || 0) - Number(b.distance || 0);
    if (distanceCompare !== 0) return distanceCompare;
    return compareProjectionEdgesByIdentity(a, b);
  });
  const visible = new Set();
  for (const edge of sorted) {
    const sourceId = edge.source?.id ?? edge.source;
    const targetId = edge.target?.id ?? edge.target;
    const sourceLimit = incidentCounts.get(sourceId) > maxPerHub;
    const targetLimit = incidentCounts.get(targetId) > maxPerHub;
    const sourceVisible = visibleCounts.get(sourceId) || 0;
    const targetVisible = visibleCounts.get(targetId) || 0;
    if ((sourceLimit && sourceVisible >= maxPerHub) || (targetLimit && targetVisible >= maxPerHub)) continue;
    visible.add(edge.key);
    visibleCounts.set(sourceId, sourceVisible + 1);
    visibleCounts.set(targetId, targetVisible + 1);
  }
  return edges.filter((edge) => visible.has(edge.key));
}

export function wrapProjectionText(value, options = {}) {
  const text = String(value || "Untitled").trim() || "Untitled";
  const maxChars = Math.max(8, Number(options.maxCharsPerLine || 16));
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";

  for (const word of words) {
    if (!line) {
      line = word;
      continue;
    }
    if (line.length + 1 + word.length <= maxChars) {
      line = `${line} ${word}`;
      continue;
    }
    lines.push(line);
    line = word;
  }

  if (line) lines.push(line);

  return lines.flatMap((candidate) => {
    if (candidate.length <= maxChars + 4) return [candidate];
    const chunks = [];
    for (let index = 0; index < candidate.length; index += maxChars) {
      chunks.push(candidate.slice(index, index + maxChars));
    }
    return chunks;
  });
}

export function buildHopNeighborhood(nodes = [], edges = [], options = {}) {
  const focusId = options.focusId || "";
  const maxDepth = Math.max(1, Number(options.maxDepth || 1));
  const nodeFilter = typeof options.nodeFilter === "function" ? options.nodeFilter : () => true;
  const edgeFilter = typeof options.edgeFilter === "function" ? options.edgeFilter : () => true;
  const edgeScore = typeof options.edgeScore === "function" ? options.edgeScore : () => 0;
  const exhaustive = options.exhaustive !== false;
  const depthSettings = options.depthSettings || {
    1: { minWeight: 5, maxSecond: 0, maxThird: 0, maxFourth: 0 },
    2: { minWeight: 4, maxSecond: 8, maxThird: 0, maxFourth: 0 },
    3: { minWeight: 3, maxSecond: 14, maxThird: 8, maxFourth: 0 },
    4: { minWeight: 2, maxSecond: 24, maxThird: 20, maxFourth: 16 }
  };
  const settings = depthSettings[Math.min(4, maxDepth)] || depthSettings[2];
  const maxNeighborsPerNode = Math.max(1, Number(options.maxNeighborsPerNode || 40));
  const highDegreeThreshold = Math.max(1, Number(options.highDegreeThreshold || 60));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const eligibleEdges = enrichProjectionEdges(nodes, edges)
    .filter((edge) => edgeFilter(edge))
    .map((edge) => ({ ...edge, score: edgeScore(edge) }))
    .sort(compareProjectionEdgesByScoreThenIdentity);

  // Total degree of every node across the filtered edge set. Used both for the
  // adaptive-depth safeguard and for surfacing high-degree ("hub") warnings.
  const degrees = new Map();
  for (const edge of eligibleEdges) {
    degrees.set(edge.source, (degrees.get(edge.source) || 0) + 1);
    degrees.set(edge.target, (degrees.get(edge.target) || 0) + 1);
  }
  const focusDegree = degrees.get(focusId) || 0;

  // Adaptive depth: expanding many hops out from a very high-degree focus node
  // can blow up node/edge counts (and browser memory). Contain such focuses to
  // a single hop so the viewer stays responsive.
  const effectiveMaxDepth = focusDegree > highDegreeThreshold ? 1 : maxDepth;

  const visibleIds = new Set();
  const distances = {};
  const truncated = new Set();

  if (focusId && byId.has(focusId)) {
    visibleIds.add(focusId);
    distances[focusId] = 0;
  }

  let frontier = new Set([focusId].filter(Boolean));
  for (let depth = 1; depth <= effectiveMaxDepth; depth++) {
    const nextFrontier = new Set();
    const candidateEdges = depth === 1
      ? eligibleEdges.filter((edge) => edge.source === focusId || edge.target === focusId)
      : eligibleEdges;
    // Cap how many new neighbors any single node contributes. Because
    // eligibleEdges is sorted by score (desc), the retained neighbors are the
    // top-N by score, and the rest are dropped to protect memory.
    const addedFromNode = new Map();
    for (const edge of candidateEdges) {
      const sourceInFrontier = frontier.has(edge.source);
      const targetInFrontier = frontier.has(edge.target);
      if (!sourceInFrontier && !targetInFrontier) continue;
      const fromId = sourceInFrontier ? edge.source : edge.target;
      const nextId = sourceInFrontier ? edge.target : edge.source;
      const nextNode = byId.get(nextId);
      if (!nextNode || visibleIds.has(nextId) || !nodeFilter(nextNode)) continue;
      const addedCount = addedFromNode.get(fromId) || 0;
      if (addedCount >= maxNeighborsPerNode) {
        truncated.add(fromId);
        continue;
      }
      addedFromNode.set(fromId, addedCount + 1);
      visibleIds.add(nextId);
      distances[nextId] = depth;
      nextFrontier.add(nextId);
    }
    frontier = nextFrontier;
    if (!frontier.size) break;
  }

  const visibleNodes = nodes
    .filter((node) => visibleIds.has(node.id) && (node.id === focusId || nodeFilter(node)))
    .sort((a, b) => compareProjectionNodesByVisibility(a, b, focusId, distances));
  const visibleNodeIds = new Set(visibleNodes.map((node) => node.id));
  const visibleEdges = eligibleEdges
    .filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target))
    .sort(compareProjectionEdgesByScoreThenIdentity);

  const degreesById = {};
  for (const node of visibleNodes) {
    degreesById[node.id] = degrees.get(node.id) || 0;
  }

  return {
    nodes: visibleNodes,
    edges: visibleEdges,
    distances,
    degrees: degreesById,
    truncated: [...truncated],
    focusDegree,
    highDegreeThreshold,
    depthLimited: effectiveMaxDepth < maxDepth
  };
}

export function findProjectionRoute(edges = [], fromId = "", toId = "", options = {}) {
  if (!fromId || !toId || fromId === toId) return null;
  const maxDepth = Math.max(1, Number(options.maxDepth || 6));
  const edgeFilter = typeof options.edgeFilter === "function" ? options.edgeFilter : () => true;
  const adjacency = new Map();
  const nodes = Array.isArray(options.nodes) ? options.nodes : [];
  for (const edge of enrichProjectionEdges(nodes, edges).filter(edgeFilter)) {
    if (!edge.source || !edge.target) continue;
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, []);
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, []);
    adjacency.get(edge.source).push({ id: edge.target, edge });
    adjacency.get(edge.target).push({ id: edge.source, edge });
  }

  const queue = [{ id: fromId, path: [fromId], edges: [] }];
  const seen = new Set([fromId]);
  while (queue.length) {
    const current = queue.shift();
    if (current.path.length - 1 >= maxDepth) continue;
    for (const next of adjacency.get(current.id) || []) {
      if (seen.has(next.id)) continue;
      const path = [...current.path, next.id];
      const routeEdges = [...current.edges, next.edge];
      if (next.id === toId) return { nodeIds: path, edges: routeEdges };
      seen.add(next.id);
      queue.push({ id: next.id, path, edges: routeEdges });
    }
  }
  return null;
}

export function layoutReadableProjection(visible = {}, options = {}) {
  const width = Number(options.width || 900);
  const height = Number(options.height || 620);
  const focusId = options.focusId || visible.focusId || "";
  const registry = options.registry || {};
  const maxDepth = Number(options.maxDepth || 4);
  const safeArea = projectionViewportSafeArea(width, height, options);
  const degreesById = visible.degrees || {};
  const highDegreeThreshold = Math.max(1, Number(visible.highDegreeThreshold || options.highDegreeThreshold || 60));
  const truncatedIds = new Set(visible.truncated || []);
  const nodes = (visible.nodes || []).map((node) => {
    const distance = visible.distances?.[node.id] || (node.id === focusId ? 0 : maxDepth);
    const degree = Number(degreesById[node.id] || 0);
    return {
      ...node,
      style: nodeProjectionStyle(node, registry),
      selected: node.id === focusId,
      distance,
      degree,
      highDegree: degree >= highDegreeThreshold || truncatedIds.has(node.id),
      depth: projectionDepthStyle(distance, node.id === focusId)
    };
  }).sort((a, b) => compareProjectionNodesByVisibility(a, b, focusId, visible.distances || {}));
  const byId = new Map(nodes.map((node) => [node.id, node]));

  for (const node of nodes) {
    node.r = node.depth.radius;
    node.labelMax = node.depth.labelMax;
    node.showLabel = node.depth.showLabel;
    node.showType = node.depth.showType;
    node.labelOpacity = node.depth.labelOpacity;
    node.opacity = node.depth.opacity;
    node.strokeOpacity = node.depth.strokeOpacity;
    node.depthScale = node.depth.scale;
    node.hasProjectionMedia = projectionNodeHasMedia(node);
  }
  const centerX = safeArea.left + (safeArea.width / 2);
  const centerY = safeArea.top + (safeArea.height / 2);
  const focus = byId.get(focusId) || nodes[0] || null;
  if (focus) {
    focus.x = centerX;
    focus.y = centerY;
    focus.r = Number(options.focusRadius || focus.depth?.radius || 62);
  }

  const edges = (visible.edges || [])
    .slice()
    .sort(compareProjectionEdgesByScoreThenIdentity)
    .map((edge, index) => {
      const source = byId.get(edge.source);
      const target = byId.get(edge.target);
      if (!source || !target || source.id === target.id) return null;
      const edgeDepth = Math.max(Number(source.distance || 0), Number(target.distance || 0));
      const edgeDepthStyle = projectionEdgeDepthStyle(edgeDepth);
      return {
        key: `${edge.source}-${edge.type}-${edge.target}-${index}`,
        source,
        target,
        type: edge.type || "related_to",
        label: options.labelForEdge ? options.labelForEdge(edge) : edge.type || "related_to",
        distance: edgeDepth,
        showLabel: edgeDepthStyle.showLabel,
        opacity: edgeDepthStyle.opacity,
        arrowOpacity: edgeDepthStyle.arrowOpacity,
        style: {
          ...relationshipProjectionStyle(edge.type || "related_to", registry),
          strokeWidth: edgeDepthStyle.strokeWidth
        }
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const distanceCompare = Number(b.distance || 0) - Number(a.distance || 0);
      if (distanceCompare !== 0) return distanceCompare;
      return compareProjectionEdgesByIdentity(a, b);
    });

  assignParallelEdgeLanes(edges);

  assignRadialClusterPositions(nodes, edges, width, height, focusId, options);
  distributeDenseDistanceRings(nodes, width, height, options);
  suppressDenseProjectionLabels(nodes, width, height, options);
  resolveProjectionNodeCollisions(nodes, width, height, {
    ...options,
    padding: Number(options.clusterPadding || options.padding || 40),
    passes: Number(options.clusterPasses || 22)
  });
  restoreClusterAngles(nodes, width, height, {
    ...options,
    clusterAngleRestore: Number(options.clusterAngleRestore ?? 0.6),
    clusterRadiusRestore: Number(options.clusterRadiusRestore ?? 0.72)
  });
  resolveProjectionNodeCollisions(nodes, width, height, {
    ...options,
    padding: Number(options.clusterFinalPadding || 14),
    passes: Number(options.clusterFinalPasses || 6)
  });
  const shouldClamp = options.clampToViewport !== false && nodes.length <= Number(options.clampNodeLimit || 80);
  if (shouldClamp) clampProjectionNodesToViewport(nodes, width, height, options);
  assignFanEdgeCurvature(edges);

  nodes.sort((a, b) => {
    const distanceCompare = Number(b.distance || 0) - Number(a.distance || 0);
    if (distanceCompare !== 0) return distanceCompare;
    return projectionNodeSortKey(a).localeCompare(projectionNodeSortKey(b));
  });

  return { nodes, edges, distances: visible.distances || {}, focusId };
}

function compareProjectionNodesByVisibility(a, b, focusId = "", distances = {}) {
  const leftFocus = a?.id === focusId ? 0 : 1;
  const rightFocus = b?.id === focusId ? 0 : 1;
  if (leftFocus !== rightFocus) return leftFocus - rightFocus;
  const leftDistance = Number(distances?.[a?.id] ?? 999);
  const rightDistance = Number(distances?.[b?.id] ?? 999);
  if (leftDistance !== rightDistance) return leftDistance - rightDistance;
  return projectionNodeSortKey(a).localeCompare(projectionNodeSortKey(b));
}

function compareProjectionEdgesByScoreThenIdentity(a, b) {
  const scoreCompare = Number(b?.score || 0) - Number(a?.score || 0);
  if (scoreCompare !== 0) return scoreCompare;
  return compareProjectionEdgesByIdentity(a, b);
}

function compareProjectionEdgesByIdentity(a, b) {
  return projectionEdgeSortKey(a).localeCompare(projectionEdgeSortKey(b));
}

function suppressDenseProjectionLabels(nodes = [], width = 900, height = 620, options = {}) {
  if (options.preserveDenseLabels === true) return;
  const totalLimit = Number(options.denseLabelNodeLimit || 260);
  const distanceLimit = Number(options.denseLabelDistanceLimit || 90);
  const labelBudget = Number(options.denseLabelMaxVisible || 220);
  const byDistance = new Map();
  for (const node of nodes) {
    const distance = Math.max(0, Number(node.distance || 0));
    byDistance.set(distance, (byDistance.get(distance) || 0) + 1);
  }
  const denseTotal = nodes.length > totalLimit;
  if (!denseTotal && ![...byDistance.values()].some((count) => count > distanceLimit)) return;

  const safeArea = projectionViewportSafeArea(width, height, options);
  const nodeCount = nodes.length;
  const virtualScale = Math.max(1, Math.sqrt(Math.max(1, nodeCount) / Number(options.clusterVirtualNodeCount || 80)));
  const layoutSafeArea = virtualScale > 1.01
    ? expandProjectionSafeArea(safeArea, virtualScale)
    : safeArea;
  const centerX = layoutSafeArea.left + layoutSafeArea.width / 2;
  const centerY = layoutSafeArea.top + layoutSafeArea.height / 2;
  const keep = new Set(nodes.filter((node) => node.selected).map((node) => node.id));

  const candidatesByDistance = [...byDistance.keys()]
    .filter((distance) => distance > 0)
    .sort((left, right) => left - right)
    .map((distance) => nodes
      .filter((node) => Math.max(1, Number(node.distance || 1)) === distance)
      .sort((a, b) => {
        const angleA = Math.atan2(Number(a.y || 0) - centerY, Number(a.x || 0) - centerX);
        const angleB = Math.atan2(Number(b.y || 0) - centerY, Number(b.x || 0) - centerX);
        return angleA - angleB || projectionNodeSortKey(a).localeCompare(projectionNodeSortKey(b));
      }));

  let remainingBudget = Math.max(0, labelBudget - keep.size);
  for (const group of candidatesByDistance) {
    if (remainingBudget <= 0) break;
    const ringLimit = remainingBudget;
    const take = Math.min(group.length, ringLimit);
    if (take <= 0) continue;
    if (take >= group.length) {
      for (const node of group) keep.add(node.id);
      remainingBudget -= group.length;
      continue;
    }
    const step = group.length / take;
    for (let index = 0; index < take; index++) {
      keep.add(group[Math.floor(index * step)]?.id);
    }
    remainingBudget -= take;
  }

  for (const node of nodes) {
    if (!node.selected && keep.has(node.id)) {
      node.showLabel = true;
      node.showType = Number(node.distance || 0) <= 1;
      node.labelMax = Math.max(14, Number(node.labelMax || 0));
      node.labelOpacity = Math.max(0.72, Number(node.labelOpacity || 0));
      continue;
    }
    if (node.selected) continue;
    const distance = Math.max(1, Number(node.distance || 1));
    const denseRing = (byDistance.get(distance) || 0) > distanceLimit;
    if ((!denseTotal && !denseRing) || keep.has(node.id)) continue;
    node.showLabel = false;
    node.showType = false;
    node.labelMax = 0;
    node.labelOpacity = 0;
  }
}

function projectionNodeSortKey(node = {}) {
  return [
    node.id,
    node.protocol_id,
    node.protocolId,
    node.key,
    node.type,
    node.title
  ].filter(Boolean).map(String).join("|").toLowerCase();
}

function projectionEdgeSortKey(edge = {}) {
  return [
    edge.source?.id || edge.source || edge.sourceId || edge.from,
    edge.target?.id || edge.target || edge.targetId || edge.to,
    edge.type,
    edge.id,
    edge.key
  ].filter(Boolean).map(String).join("|").toLowerCase();
}

function assignRadialClusterPositions(nodes, edges, width, height, focusId, options = {}) {
  const safeArea = projectionViewportSafeArea(width, height, options);
  const nodeCount = nodes.length;
  const virtualScale = Math.max(1, Math.sqrt(Math.max(1, nodeCount) / Number(options.clusterVirtualNodeCount || 80)));
  const layoutSafeArea = virtualScale > 1.01
    ? expandProjectionSafeArea(safeArea, virtualScale)
    : safeArea;
  const centerX = layoutSafeArea.left + (layoutSafeArea.width / 2);
  const centerY = layoutSafeArea.top + (layoutSafeArea.height / 2);
  // Ring radii must fit inside the viewport box, otherwise the final clamp
  // squashes the outer hops onto the borders and destroys the clustering.
  const distancesPresent = nodes
    .map((node) => Number(node.distance || 0))
    .filter((value) => Number.isFinite(value) && value > 0);
  const maxDistancePresent = Math.max(1, ...distancesPresent);
  // The first ring MUST clear the focus node, otherwise hop-1 collides with the
  // focus and gets flung across the centre — which makes every child angle
  // meaningless and scatters the whole tree.
  const focusRadius = Number(options.focusRadius || 62);
  const focusClearance = Number(options.clusterFocusClearance ?? (focusRadius + 120));
  const ringMargin = Number(options.clusterRingMargin ?? 74);
  const availableRadius = Math.max(
    focusClearance + 90,
    (Math.min(layoutSafeArea.width, layoutSafeArea.height) / 2) - ringMargin
  );
  const preferredGap = Number(options.clusterRingGap ?? 188);
  let ringRadii;
  if (options.ringRadii) {
    ringRadii = options.ringRadii;
  } else if (maxDistancePresent <= 1) {
    ringRadii = [0, focusClearance];
  } else {
    const gap = Math.min(preferredGap, (availableRadius - focusClearance) / (maxDistancePresent - 1));
    ringRadii = [0, focusClearance];
    for (let depth = 2; depth <= maxDistancePresent; depth++) {
      ringRadii[depth] = focusClearance + (gap * (depth - 1));
    }
  }
  const maxIndex = ringRadii.length - 1;
  // Cap how wide a parent's children may fan so descendants hug the parent's
  // outward direction instead of spreading across the whole inherited wedge.
  const maxFan = clampNumber(Number(options.clusterMaxFan ?? 1.55), 0.25, Math.PI * 2, 1.55);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const focus = byId.get(focusId) || nodes.find((node) => node.selected) || null;

  const adjacency = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    const sourceId = edge.source?.id ?? edge.source;
    const targetId = edge.target?.id ?? edge.target;
    if (sourceId === targetId) continue;
    if (adjacency.has(sourceId) && byId.has(targetId)) adjacency.get(sourceId).push(targetId);
    if (adjacency.has(targetId) && byId.has(sourceId)) adjacency.get(targetId).push(sourceId);
  }

  // Attach each node to the neighbor one hop closer to the focus so descendants
  // nest inside the angular wedge of the hop-1 node they branch from.
  const childrenOf = new Map(nodes.map((node) => [node.id, []]));
  const rootIds = [];
  for (const node of nodes) {
    if (!focus || node.id === focus.id) continue;
    const distance = Number(node.distance || 0);
    if (distance <= 1) {
      rootIds.push(node.id);
      continue;
    }
    let parentId = null;
    let parentKey = null;
    for (const neighborId of adjacency.get(node.id) || []) {
      const neighbor = byId.get(neighborId);
      if (!neighbor || Number(neighbor.distance || 0) !== distance - 1) continue;
      const key = projectionNodeSortKey(neighbor);
      if (parentId === null || key < parentKey) {
        parentId = neighborId;
        parentKey = key;
      }
    }
    if (parentId !== null) childrenOf.get(parentId).push(node.id);
    else rootIds.push(node.id);
  }

  const sortIds = (ids) => ids
    .slice()
    .sort((a, b) => projectionNodeSortKey(byId.get(a)).localeCompare(projectionNodeSortKey(byId.get(b))));
  for (const [key, list] of childrenOf) childrenOf.set(key, sortIds(list));
  const roots = sortIds(rootIds);

  const weightCache = new Map();
  const weightOf = (id) => {
    if (weightCache.has(id)) return weightCache.get(id);
    weightCache.set(id, 1);
    const kids = childrenOf.get(id) || [];
    if (!kids.length) return 1;
    let total = 0;
    for (const kid of kids) total += weightOf(kid);
    const weight = Math.max(1, total);
    weightCache.set(id, weight);
    return weight;
  };

  const tightness = clampNumber(Number(options.clusterTightness ?? 0.78), 0.3, 1, 0.78);

  const placeSubtree = (id, angleStart, angleEnd) => {
    const node = byId.get(id);
    if (!node) return;
    const depth = Math.min(maxIndex, Math.max(1, Number(node.distance || 1)));
    const radius = ringRadii[depth] || (300 + depth * 260);
    const mid = (angleStart + angleEnd) / 2;
    node.x = centerX + Math.cos(mid) * radius;
    node.y = centerY + Math.sin(mid) * radius;
    node.clusterAngle = mid;
    node.clusterRadius = radius;
    const kids = childrenOf.get(id) || [];
    if (!kids.length) return;
    const totalWeight = kids.reduce((sum, kid) => sum + weightOf(kid), 0) || kids.length;
    // Keep each child fan narrower than the inherited wedge AND capped so siblings
    // hug the parent's outward direction rather than spraying across the canvas.
    const inheritedSpan = (angleEnd - angleStart) * tightness;
    const span = Math.min(inheritedSpan, maxFan);
    let cursor = mid - (span / 2);
    for (const kid of kids) {
      const kidSpan = span * (weightOf(kid) / totalWeight);
      placeSubtree(kid, cursor, cursor + kidSpan);
      cursor += kidSpan;
    }
  };

  if (focus) {
    focus.x = centerX;
    focus.y = centerY;
    focus.clusterAngle = 0;
  }

  const totalRootWeight = roots.reduce((sum, id) => sum + weightOf(id), 0) || roots.length || 1;
  const clusterGap = roots.length > 1 ? clampNumber(Number(options.clusterGap ?? 0.05), 0, 0.4, 0.05) : 0;
  const usableSpan = (Math.PI * 2) - (clusterGap * roots.length);
  let cursor = -Math.PI / 2;
  for (const id of roots) {
    const rootSpan = usableSpan * (weightOf(id) / totalRootWeight);
    placeSubtree(id, cursor, cursor + rootSpan);
    cursor += rootSpan + clusterGap;
  }
}

function distributeDenseDistanceRings(nodes, width, height, options = {}) {
  const groups = new Map();
  for (const node of nodes) {
    if (node.selected) continue;
    const distance = Math.max(1, Number(node.distance || 1));
    if (!groups.has(distance)) groups.set(distance, []);
    groups.get(distance).push(node);
  }
  if (!groups.size) return;

  const safeArea = projectionViewportSafeArea(width, height, options);
  const nodeCount = nodes.length;
  const virtualScale = Math.max(1, Math.sqrt(Math.max(1, nodeCount) / Number(options.clusterVirtualNodeCount || 80)));
  const layoutSafeArea = virtualScale > 1.01
    ? expandProjectionSafeArea(safeArea, virtualScale)
    : safeArea;
  const centerX = layoutSafeArea.left + layoutSafeArea.width / 2;
  const centerY = layoutSafeArea.top + layoutSafeArea.height / 2;
  const baseSpacing = Number(options.clusterDenseSpacing || 172);
  const ringStep = Number(options.clusterDenseRingStep || baseSpacing * 0.86);
  const threshold = Number(options.clusterDenseThreshold || 28);

  for (const [distance, group] of groups) {
    if (group.length < threshold) continue;
    const sorted = group.slice().sort((a, b) => {
      const angleA = Math.atan2(Number(a.y || 0) - centerY, Number(a.x || 0) - centerX);
      const angleB = Math.atan2(Number(b.y || 0) - centerY, Number(b.x || 0) - centerX);
      const angleCompare = angleA - angleB;
      if (Math.abs(angleCompare) > 0.0001) return angleCompare;
      return projectionNodeSortKey(a).localeCompare(projectionNodeSortKey(b));
    });
    const currentRadii = sorted.map((node) => Math.hypot(Number(node.x || 0) - centerX, Number(node.y || 0) - centerY)).filter(Number.isFinite);
    const baseRadius = Math.max(
      Number(options.focusRadius || 62) + baseSpacing,
      currentRadii.length ? Math.min(...currentRadii) : (Number(options.focusRadius || 62) + baseSpacing),
      (distance * baseSpacing) + Number(options.focusRadius || 62)
    );
    const firstCapacity = Math.max(6, Math.floor((Math.PI * 2 * baseRadius) / baseSpacing));
    if (sorted.length <= firstCapacity) continue;

    let remaining = sorted.length;
    let cursor = 0;
    let ring = 0;
    while (remaining > 0) {
      const radius = baseRadius + ring * ringStep;
      const capacity = Math.max(6, Math.floor((Math.PI * 2 * radius) / baseSpacing));
      const take = Math.min(remaining, capacity);
      const angleOffset = -Math.PI / 2 + (ring % 2 ? Math.PI / Math.max(1, take) : 0);
      for (let index = 0; index < take; index++) {
        const node = sorted[cursor + index];
        const angle = angleOffset + (Math.PI * 2 * index) / take;
        node.x = centerX + Math.cos(angle) * radius;
        node.y = centerY + Math.sin(angle) * radius;
        node.clusterAngle = angle;
        node.clusterRadius = radius;
      }
      cursor += take;
      remaining -= take;
      ring += 1;
    }
  }
}

function restoreClusterAngles(nodes, width, height, options = {}) {
  const safeArea = projectionViewportSafeArea(width, height, options);
  const centerX = safeArea.left + (safeArea.width / 2);
  const centerY = safeArea.top + (safeArea.height / 2);
  const blend = clampNumber(Number(options.clusterAngleRestore ?? 0.4), 0, 1, 0.4);
  const radiusBlend = clampNumber(Number(options.clusterRadiusRestore ?? 0.5), 0, 1, 0.5);
  if (blend <= 0 && radiusBlend <= 0) return;
  for (const node of nodes) {
    if (node.selected || typeof node.clusterAngle !== "number") continue;
    const dx = node.x - centerX;
    const dy = node.y - centerY;
    const currentRadius = Math.hypot(dx, dy) || 1;
    const currentAngle = Math.atan2(dy, dx);
    let delta = node.clusterAngle - currentAngle;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    const angle = currentAngle + (delta * blend);
    // Pull the node back toward its assigned ring so collisions cannot collapse a
    // hop into the focus or bleed nodes across neighbouring rings.
    const targetRadius = typeof node.clusterRadius === "number" ? node.clusterRadius : currentRadius;
    const radius = currentRadius + ((targetRadius - currentRadius) * radiusBlend);
    node.x = centerX + Math.cos(angle) * radius;
    node.y = centerY + Math.sin(angle) * radius;
  }
}

function clampProjectionNodesToViewport(nodes, width, height, options = {}) {
  const safeArea = projectionViewportSafeArea(width, height, options);
  for (const node of nodes) {
    if (node?.selected) continue;
    const bounds = projectionNodeBounds(node);
    if (bounds.minX < safeArea.left) {
      node.x += safeArea.left - bounds.minX;
    }
    if (bounds.maxX > safeArea.right) {
      node.x -= bounds.maxX - safeArea.right;
    }
    const nextBoundsX = projectionNodeBounds(node);
    if (nextBoundsX.minY < safeArea.top) {
      node.y += safeArea.top - nextBoundsX.minY;
    }
    if (nextBoundsX.maxY > safeArea.bottom) {
      node.y -= nextBoundsX.maxY - safeArea.bottom;
    }
  }
}

function expandProjectionSafeArea(safeArea, scale = 1) {
  const resolvedScale = Math.max(1, Number(scale) || 1);
  const centerX = safeArea.left + safeArea.width / 2;
  const centerY = safeArea.top + safeArea.height / 2;
  const width = safeArea.width * resolvedScale;
  const height = safeArea.height * resolvedScale;
  return {
    left: centerX - width / 2,
    right: centerX + width / 2,
    top: centerY - height / 2,
    bottom: centerY + height / 2,
    width,
    height
  };
}

export function fitReadableProjectionViewport(nodes = [], options = {}) {
  if (!nodes.length) return { x: 0, y: 0, scale: 1 };
  const width = Number(options.width || 900);
  const height = Number(options.height || 620);
  const safeArea = projectionViewportSafeArea(width, height, options, Number(options.padding || 48));
  const maxScale = Number(options.maxScale || 1.9);
  const minScale = Number(options.minScale || 0.26);
  const bounds = nodes.reduce((acc, node) => mergeBounds(acc, projectionNodeBounds(node)), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const graphWidth = Math.max(1, bounds.maxX - bounds.minX);
  const graphHeight = Math.max(1, bounds.maxY - bounds.minY);
  const scale = clampNumber(Math.min(safeArea.width / graphWidth, safeArea.height / graphHeight, maxScale), minScale, maxScale, 1);
  const x = safeArea.left + (safeArea.width / 2) - ((bounds.minX + bounds.maxX) / 2) * scale;
  const y = safeArea.top + (safeArea.height / 2) - ((bounds.minY + bounds.maxY) / 2) * scale;
  return { x, y, scale };
}

function projectionViewportSafeArea(width, height, options = {}, fallbackInset = 18) {
  const uniform = Number(options.viewportPadding ?? fallbackInset);
  const left = Number(options.viewportPaddingLeft ?? uniform);
  const rightInset = Number(options.viewportPaddingRight ?? uniform);
  const top = Number(options.viewportPaddingTop ?? uniform);
  const bottomInset = Number(options.viewportPaddingBottom ?? uniform);
  const right = Math.max(left + 1, width - rightInset);
  const bottom = Math.max(top + 1, height - bottomInset);
  return {
    left,
    right,
    top,
    bottom,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top)
  };
}

export function resolveProjectionNodeCollisions(nodes = [], width = 900, height = 620, options = {}) {
  const padding = Number(options.padding || 92);
  const passes = Number(options.passes || 24);
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        if (a.selected || b.selected) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy) || 1;
        const minDistance = projectionCollisionRadius(a) + projectionCollisionRadius(b) + padding;
        if (distance >= minDistance) continue;
        const push = (minDistance - distance) / 2;
        const nx = dx / distance;
        const ny = dy / distance;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }
}

export function buildReadableTravelOverlayMarkup(fromNode, toNode, viewport, options = {}) {
  const routeNodes = Array.isArray(options.routeNodes) && options.routeNodes.length >= 2
    ? options.routeNodes
    : [fromNode, toNode].filter(Boolean);
  if (routeNodes.length < 2 || !viewport) return "";
  const lift = Number(options.lift || 0.14);
  const maxLift = Number(options.maxLift || 72);
  const points = routeNodes.map((node) => ({
    x: Number(node.x || 0) * viewport.scale + viewport.x,
    y: Number(node.y || 0) * viewport.scale + viewport.y
  }));
  const segments = [];
  for (let index = 0; index < points.length - 1; index++) {
    const from = points[index];
    const to = points[index + 1];
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const railHeight = Math.min(maxLift, distance * lift);
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2 - railHeight;
    const delay = index * 180;
    segments.push(`<path class="graph-travel-rail" d="M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}" fill="none" style="--travel-delay: ${delay}ms"></path>`);
    segments.push(`<circle class="graph-travel-step" cx="${to.x}" cy="${to.y}" r="${index === points.length - 2 ? 7 : 5}" style="--travel-delay: ${delay + 120}ms"></circle>`);
  }
  return `
    <circle class="graph-travel-start" cx="${points[0].x}" cy="${points[0].y}" r="6"></circle>
    ${segments.join("")}
  `;
}

function arrangeNeighborhoodNodes(visibleNodes, selectedIndex, registry) {
  const centerX = 450;
  const centerY = 310;
  const radius = visibleNodes.length > 10 ? 245 : 205;
  return visibleNodes.map((node, index) => {
    const selected = index === selectedIndex;
    const base = projectionNode(node, selected, registry);
    if (selected) return { ...base, x: centerX, y: centerY };
    const orbitIndex = index > selectedIndex ? index - 1 : index;
    const orbitCount = Math.max(1, visibleNodes.length - 1);
    const angle = (Math.PI * 2 * orbitIndex) / orbitCount - Math.PI / 2;
    return {
      ...base,
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius
    };
  });
}

function arrangeOverviewNodes(visibleNodes, selectedIndex, registry) {
  const count = visibleNodes.length;
  const columns = count <= 1 ? 1 : count <= 4 ? 2 : Math.min(4, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / Math.max(1, columns)));
  const gapX = columns > 1 ? 620 / (columns - 1) : 0;
  const gapY = rows > 1 ? 360 / (rows - 1) : 0;
  const startX = columns > 1 ? 140 : 450;
  const startY = rows > 1 ? 150 : 310;
  return visibleNodes.map((node, index) => {
    const column = columns ? index % columns : 0;
    const row = columns ? Math.floor(index / columns) : 0;
    return {
      ...projectionNode(node, index === selectedIndex, registry),
      x: startX + column * gapX,
      y: startY + row * gapY
    };
  });
}

function projectionNode(node, selected, registry) {
  return {
    key: nodeKey(node),
    source: node,
    title: node.title || node.id || "Untitled",
    type: node.type || node.data?.type || node.frontMatter?.type,
    selected,
    style: nodeProjectionStyle(node, registry)
  };
}

function nodeRelationships(node) {
  const candidates = [
    node?.frontMatter?.relationships,
    node?.relationships,
    node?.data?.relationships
  ];
  const relationships = candidates.find(Array.isArray) || [];
  return relationships.map((relationship) => ({
    ...relationship,
    target: relationship.target || relationship.to || relationship.node || relationship.id
  }));
}

function enrichProjectionEdges(nodes = [], edges = []) {
  const deduped = dedupeProjectionEdges(pruneFlattenedTrailEdges(nodes, edges));
  const seen = new Set(deduped.map((edge) => `${normalizeNodeRef(edge.source)}::${edge.type || "related_to"}::${normalizeNodeRef(edge.target)}`));
  const synthetic = synthesizeTrailProjectionEdges(nodes, seen);
  return [...deduped, ...synthetic];
}

function assignFanEdgeCurvature(edges = []) {
  // For each node that appears as source OR target of multiple edges, sort those
  // edges by angle to the other endpoint and assign staggered curvature offsets
  // so edges fanning out from the same hub arc apart, separating their label midpoints.
  const fanSpacing = 52; // px of curvature per rank step

  function applyHub(group, getHub, getOther, signFactor) {
    if (group.length < 2) return;
    const hub = getHub(group[0]);
    const hx = Number(hub?.x || 0);
    const hy = Number(hub?.y || 0);
    const sorted = group.slice().sort((a, b) => {
      const ao = getOther(a);
      const bo = getOther(b);
      const aA = Math.atan2((ao?.y || 0) - hy, (ao?.x || 0) - hx);
      const bA = Math.atan2((bo?.y || 0) - hy, (bo?.x || 0) - hx);
      return aA - bA;
    });
    const n = sorted.length;
    sorted.forEach((edge, i) => {
      const rank = i - (n - 1) / 2;
      edge.fanCurvatureOffset = (edge.fanCurvatureOffset || 0) + rank * fanSpacing * signFactor;
    });
  }

  for (const edge of edges) edge.fanCurvatureOffset = 0;

  const bySource = new Map();
  for (const edge of edges) {
    const sid = String(edge?.source?.id || "");
    if (!bySource.has(sid)) bySource.set(sid, []);
    bySource.get(sid).push(edge);
  }
  for (const group of bySource.values()) applyHub(group, e => e.source, e => e.target, 1);

  const byTarget = new Map();
  for (const edge of edges) {
    const tid = String(edge?.target?.id || "");
    if (!byTarget.has(tid)) byTarget.set(tid, []);
    byTarget.get(tid).push(edge);
  }
  for (const group of byTarget.values()) applyHub(group, e => e.target, e => e.source, -1);
}

function assignParallelEdgeLanes(edges = []) {
  const groups = new Map();
  for (const edge of edges) {
    const sourceId = String(edge?.source?.id || edge?.source || "");
    const targetId = String(edge?.target?.id || edge?.target || "");
    const pairKey = [sourceId, targetId].sort().join("::");
    if (!groups.has(pairKey)) groups.set(pairKey, []);
    groups.get(pairKey).push(edge);
  }

  for (const group of groups.values()) {
    group
      .sort((a, b) => {
        const sourceCompare = String(a.source?.id || a.source || "").localeCompare(String(b.source?.id || b.source || ""));
        if (sourceCompare !== 0) return sourceCompare;
        const targetCompare = String(a.target?.id || a.target || "").localeCompare(String(b.target?.id || b.target || ""));
        if (targetCompare !== 0) return targetCompare;
        const typeCompare = String(a.type || "").localeCompare(String(b.type || ""));
        if (typeCompare !== 0) return typeCompare;
        return String(a.key || "").localeCompare(String(b.key || ""));
      })
      .forEach((edge, index, all) => {
        edge.parallelEdgeCount = all.length;
        edge.parallelEdgeIndex = index;
        edge.parallelEdgeLane = index - (all.length - 1) / 2;
      });
  }
}

function pruneFlattenedTrailEdges(nodes = [], edges = []) {
  const trailSequences = new Map();
  for (const node of nodes) {
    const trailRef = primaryNodeRef(node);
    const sequence = trailNodeSequence(node);
    if (!trailRef || !sequence.length) continue;
    trailSequences.set(trailRef, {
      first: sequence[0],
      sequence: new Set(sequence)
    });
  }

  return edges.filter((edge) => {
    const sourceRef = normalizeNodeRef(edge?.source);
    const targetRef = normalizeNodeRef(edge?.target);
    const type = edge?.type || "related_to";
    const trail = trailSequences.get(sourceRef);
    if (!trail || !targetRef) return true;
    if (type === "starts_with") return targetRef === trail.first;
    if (type === "continues_to" && trail.sequence.has(targetRef)) return false;
    return true;
  });
}

function synthesizeTrailProjectionEdges(nodes = [], seen = new Set()) {
  const nodeRefSet = new Set();
  nodes.forEach((node) => {
    nodeRefs(node).forEach((ref) => nodeRefSet.add(ref));
  });

  const syntheticEdges = [];
  for (const node of nodes) {
    const trailRef = primaryNodeRef(node);
    if (!trailRef) continue;
    const sequence = trailNodeSequence(node).filter((ref) => nodeRefSet.has(ref));
    if (!sequence.length) continue;

    addSyntheticEdge(syntheticEdges, seen, trailRef, sequence[0], "starts_with");
    for (let index = 1; index < sequence.length; index += 1) {
      addSyntheticEdge(syntheticEdges, seen, sequence[index - 1], sequence[index], "continues_to");
    }

    for (const branch of trailBranchEdges(node, nodeRefSet)) {
      addSyntheticEdge(syntheticEdges, seen, branch.source, branch.target, branch.type || "continues_to");
    }
  }
  return syntheticEdges;
}

function addSyntheticEdge(edges, seen, source, target, type) {
  const sourceRef = normalizeNodeRef(source);
  const targetRef = normalizeNodeRef(target);
  if (!sourceRef || !targetRef || sourceRef === targetRef) return;
  const key = `${sourceRef}::${type || "related_to"}::${targetRef}`;
  if (seen.has(key)) return;
  seen.add(key);
  edges.push({
    source: sourceRef,
    target: targetRef,
    type: type || "related_to",
    origin: "trail",
    weight: 6,
    visibility: "primary"
  });
}

function trailNodeSequence(node) {
  const candidates = [
    node?.trail_nodes,
    node?.frontMatter?.trail_nodes,
    node?.frontMatter?.nodes,
    node?.data?.trail_nodes,
    node?.data?.nodes
  ];
  const sequence = candidates.find(Array.isArray) || [];
  return sequence.map(normalizeNodeRef).filter(Boolean);
}

function trailBranchEdges(node, nodeRefSet = new Set()) {
  const branches = [
    node?.trail_branches,
    node?.frontMatter?.trail_branches,
    node?.frontMatter?.branches,
    node?.data?.trail_branches,
    node?.data?.branches
  ].find(Array.isArray) || [];

  const edges = [];
  for (const branch of branches) {
    const after = normalizeNodeRef(branch?.after);
    if (!after || !nodeRefSet.has(after)) continue;
    const choices = Array.isArray(branch?.choices) ? branch.choices : [];
    for (const choice of choices) {
      const choiceNodes = Array.isArray(choice?.nodes) ? choice.nodes.map(normalizeNodeRef).filter(Boolean) : [];
      if (!choiceNodes.length) continue;
      if (nodeRefSet.has(choiceNodes[0])) {
        edges.push({ source: after, target: choiceNodes[0], type: "continues_to" });
      }
      for (let index = 1; index < choiceNodes.length; index += 1) {
        if (!nodeRefSet.has(choiceNodes[index - 1]) || !nodeRefSet.has(choiceNodes[index])) continue;
        edges.push({ source: choiceNodes[index - 1], target: choiceNodes[index], type: "continues_to" });
      }
    }
  }
  return edges;
}

function nodeRefs(node) {
  return [
    node?.id,
    node?.protocolId,
    node?.protocol_id,
    node?.slug,
    node?.title,
    node?.relativePath,
    node?.path,
    node?.filePath,
    node?.frontMatter?.id,
    node?.frontMatter?.slug
  ].filter(Boolean).map(normalizeNodeRef);
}

function projectionCollisionRadius(node) {
  const base = Number(node.r || 24);
  if (node.showLabel === false) return base + 8;
  const metrics = projectionLabelMetrics(node);
  const typeWidth = node.showType === false ? 0 : Math.min(132, Math.max(54, String(node.type || "node").length * 6.8 + 22));
  return Math.max(base + 24, metrics.width * 0.68, typeWidth * 0.6);
}

function projectionNodeBounds(node) {
  const radius = Number(node.r || 24);
  const metrics = node.showLabel === false ? { width: 0, height: 0 } : projectionLabelMetrics(node);
  const typeWidth = node.showType === false ? 0 : Math.min(132, Math.max(54, String(node.type || "node").length * 6.8 + 22));
  const labelExternal = node.showLabel !== false;
  const labelWidth = labelExternal ? metrics.width : 0;
  const halfWidth = Math.max(radius, labelWidth / 2, typeWidth / 2);
  const top = radius + (node.showType === false ? 0 : 22) + (node.showLabel === false || !labelExternal ? 0 : metrics.height + 12);
  const bottom = radius + (node.showType === false ? 0 : 20);
  return {
    minX: Number(node.x || 0) - halfWidth,
    minY: Number(node.y || 0) - top,
    maxX: Number(node.x || 0) + halfWidth,
    maxY: Number(node.y || 0) + bottom
  };
}

function fallbackIconLabel(value) {
  return String(value || "node")
    .split(/\s+|_/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "N";
}

function projectionLabelMetrics(node) {
  const distance = Number(node.distance || 0);
  const maxCharsPerLine = node.selected ? 18 : distance <= 1 ? 16 : 14;
  const lines = wrapProjectionText(node.title || node.id || "Untitled", { maxCharsPerLine });
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
  return {
    lines,
    width: Math.max(72, Math.min(240, longest * 8.8 + 24)),
    height: Math.max(22, lines.length * 14 + 8)
  };
}

function mergeBounds(acc, bounds) {
  acc.minX = Math.min(acc.minX, bounds.minX);
  acc.minY = Math.min(acc.minY, bounds.minY);
  acc.maxX = Math.max(acc.maxX, bounds.maxX);
  acc.maxY = Math.max(acc.maxY, bounds.maxY);
  return acc;
}

function dedupeProjectionEdges(edges = []) {
  const seen = new Set();
  return edges.filter((edge) => {
    const key = [edge.source, edge.target, edge.type || "related_to"].join("::");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function projectionDepthStyle(distance, selected = false) {
  if (selected || Number(distance || 0) <= 0) {
    return {
      radius: 62,
      scale: 1,
      opacity: 1,
      strokeOpacity: 1,
      labelOpacity: 1,
      labelMax: 30,
      showLabel: true,
      showType: true
    };
  }

  const depth = Math.min(4, Math.max(1, Number(distance || 1)));
  const styles = {
    1: { radius: 48, scale: 0.96, opacity: 0.98, strokeOpacity: 0.96, labelOpacity: 1, labelMax: 24, showLabel: true, showType: true },
    2: { radius: 34, scale: 0.76, opacity: 0.58, strokeOpacity: 0.54, labelOpacity: 0.62, labelMax: 16, showLabel: true, showType: false },
    3: { radius: 22, scale: 0.52, opacity: 0.28, strokeOpacity: 0.28, labelOpacity: 0.34, labelMax: 0, showLabel: false, showType: false },
    4: { radius: 14, scale: 0.34, opacity: 0.14, strokeOpacity: 0.18, labelOpacity: 0.24, labelMax: 0, showLabel: false, showType: false }
  };
  return styles[depth] || styles[4];
}

function projectionEdgeDepthStyle(distance) {
  const depth = Math.min(4, Math.max(1, Number(distance || 1)));
  const styles = {
    1: { opacity: 0.82, arrowOpacity: 0.95, strokeWidth: 2.8, showLabel: true },
    2: { opacity: 0.60, arrowOpacity: 0.70, strokeWidth: 2, showLabel: false },
    3: { opacity: 0.40, arrowOpacity: 0.50, strokeWidth: 1.5, showLabel: false },
    4: { opacity: 0.28, arrowOpacity: 0.38, strokeWidth: 1.2, showLabel: false }
  };
  return styles[depth] || styles[4];
}

function projectionEdgeGeometry(edge, options = {}) {
  const dx = Number(edge?.target?.x || 0) - Number(edge?.source?.x || 0);
  const dy = Number(edge?.target?.y || 0) - Number(edge?.source?.y || 0);
  const distance = Math.max(1, Math.hypot(dx, dy));
  const targetInset = Math.max(0, Number(options.targetInset || 0));
  const sourceInset = Math.max(0, Number(options.sourceInset || 0));
  const ux = dx / distance;
  const uy = dy / distance;
  const sourceX = Number(edge?.source?.x || 0) + ux * sourceInset;
  const sourceY = Number(edge?.source?.y || 0) + uy * sourceInset;
  const targetX = Number(edge?.target?.x || 0) - ux * targetInset;
  const targetY = Number(edge?.target?.y || 0) - uy * targetInset;
  const lane = Number(edge?.parallelEdgeLane || 0);
  const bundleSpacing = Number(options.bundleSpacing || 26);
  const baseOffset = Math.min(42, Math.max(18, distance * 0.08));
  const offset = baseOffset + Math.abs(lane) * bundleSpacing;
  const laneOffset = lane === 0 ? baseOffset : offset * Math.sign(lane);
  const fanOffset = Number(edge?.fanCurvatureOffset || 0);
  const signedOffset = laneOffset + fanOffset;
  const normalX = (-dy / distance) * signedOffset;
  const normalY = (dx / distance) * signedOffset;
  return {
    sourceX,
    sourceY,
    targetX,
    targetY,
    controlX: (sourceX + targetX) / 2 + normalX,
    controlY: (sourceY + targetY) / 2 + normalY
  };
}

function projectionQuadraticPoint(geometry, t = 0.5) {
  const oneMinusT = 1 - t;
  return {
    x: oneMinusT * oneMinusT * geometry.sourceX + 2 * oneMinusT * t * geometry.controlX + t * t * geometry.targetX,
    y: oneMinusT * oneMinusT * geometry.sourceY + 2 * oneMinusT * t * geometry.controlY + t * t * geometry.targetY
  };
}

function projectionQuadraticTangent(geometry, t = 0.96) {
  const oneMinusT = 1 - t;
  return {
    x: 2 * oneMinusT * (geometry.controlX - geometry.sourceX) + 2 * t * (geometry.targetX - geometry.controlX),
    y: 2 * oneMinusT * (geometry.controlY - geometry.sourceY) + 2 * t * (geometry.targetY - geometry.controlY)
  };
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (Number.isNaN(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function primaryNodeRef(node) {
  return normalizeNodeRef(node?.protocolId || node?.protocol_id || node?.id || node?.slug || node?.title || "");
}

function nodeKey(node) {
  return node?.id || node?.slug || node?.relativePath || node?.path || node?.filePath || node?.title || "node";
}

function normalizeNodeRef(value) {
  return String(value || "")
    .trim()
    .replace(/^node\//i, "")
    .toLowerCase();
}

function unique(values) {
  return [...new Set(values)];
}
