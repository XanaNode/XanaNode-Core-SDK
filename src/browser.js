import {
  buildProjectionSceneMarkup,
  fitReadableProjectionViewport
} from "./projection.js";

export * from "./projection.js";
export * from "./viewer-engine.js";

export function buildViewerGraphCaption(graphModel = {}, options = {}) {
  const nodes = Array.isArray(graphModel.nodes) ? graphModel.nodes : [];
  const findTitleById = typeof options.findTitleById === "function" ? options.findTitleById : null;
  const focusId = graphModel.focusId || "";
  const dense = Boolean(options.dense);
  const maxIncident = Number(options.maxIncident || 0);
  if (focusId) {
    const focusTitle = findTitleById?.(focusId) || focusId;
    return `${nodes.length} visible node${nodes.length === 1 ? "" : "s"} connected to ${focusTitle}${dense ? ` · dense view (${maxIncident} direct/incident connections at peak)` : ""}`;
  }
  return `${nodes.length} visible node${nodes.length === 1 ? "" : "s"}`;
}

export function buildViewerGraphStageMarkup(graphModel = {}, options = {}) {
  const caption = options.caption || buildViewerGraphCaption(graphModel, options);
  const canvasSize = normalizeViewerCanvasSize({
    width: options.width,
    height: options.height
  });
  const scene = buildProjectionSceneMarkup(graphModel, {
    viewport: options.viewport,
    width: canvasSize.width,
    height: canvasSize.height,
    ariaLabel: options.ariaLabel || "XanaNode graph projection",
    caption,
    stagedReveal: options.stagedReveal,
    surfaceClass: options.surfaceClass || "graph-surface",
    travelMarkup: options.travelMarkup || "",
    labelForEdge: options.labelForEdge,
    mediaSrcForNode: options.mediaSrcForNode,
    iconSrcForNode: options.iconSrcForNode,
    edgeScope: options.edgeScope,
    edgeLabels: options.edgeLabels,
    maxRenderedEdgesPerHub: options.maxRenderedEdgesPerHub
  });
  return {
    caption,
    markup: scene.markup
  };
}

export function fitViewerGraphViewport(nodes = [], options = {}) {
  const readableNodes = nodes.filter((node) => node?.selected || Number(node?.distance || 0) <= 1);
  const targetNodes = readableNodes.length ? readableNodes : nodes;
  const canvasSize = normalizeViewerCanvasSize({
    width: options.width,
    height: options.height
  });
  return fitReadableProjectionViewport(targetNodes, {
    padding: Number(options.padding || 128),
    width: canvasSize.width,
    height: canvasSize.height,
    viewportPaddingLeft: Number(options.viewportPaddingLeft || 0),
    viewportPaddingRight: Number(options.viewportPaddingRight || 0),
    viewportPaddingTop: Number(options.viewportPaddingTop || 0),
    viewportPaddingBottom: Number(options.viewportPaddingBottom || 0),
    maxScale: Number(options.maxScale || 1.45),
    minScale: Number(options.minScale || 0.66)
  });
}

export function normalizeViewerCanvasSize(canvasSize = {}, options = {}) {
  const fallbackWidth = Number(options.fallbackWidth || 900);
  const fallbackHeight = Number(options.fallbackHeight || 620);
  const minWidth = Number(options.minWidth || 420);
  const minHeight = Number(options.minHeight || 420);
  return {
    width: Math.max(minWidth, Math.round(Number(canvasSize?.width) || fallbackWidth)),
    height: Math.max(minHeight, Math.round(Number(canvasSize?.height) || fallbackHeight))
  };
}

export function viewerGraphPointFromClient(clientX, clientY, rect, viewport, canvasSize = {}) {
  if (!rect || !viewport) return { x: 0, y: 0 };
  const size = normalizeViewerCanvasSize(canvasSize);
  const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * size.width;
  const svgY = ((clientY - rect.top) / Math.max(1, rect.height)) * size.height;
  return {
    x: (svgX - viewport.x) / viewport.scale,
    y: (svgY - viewport.y) / viewport.scale
  };
}

export function resolveViewerMediaCandidate(candidate, options = {}) {
  const value = String(candidate || "").trim();
  if (!value) return "";
  if (/^(https?:|data:|blob:|file:)/i.test(value)) return value;
  if (/^[A-Za-z]:[\\/]/.test(value)) {
    return typeof options.toFileHref === "function"
      ? options.toFileHref(value)
      : value;
  }
  if (value.startsWith("/")) return value;
  if (typeof options.normalizeSiteAssetUrl === "function") {
    const normalized = options.normalizeSiteAssetUrl(value);
    if (normalized) return normalized;
  }
  if (options.resolveRelativeWorkspaceAssets === false) return "";
  // Try workspace root first (authored assets live here), then source-pack (imported assets)
  if (options.workspaceRoot && typeof options.toFileHref === "function") {
    const joined = `${String(options.workspaceRoot).replace(/[\\/]+$/, "")}/${value.replace(/\\/g, "/")}`;
    return options.toFileHref(joined);
  }
  if (options.sourcePackRoot && typeof options.toFileHref === "function") {
    const joined = `${String(options.sourcePackRoot).replace(/[\\/]+$/, "")}/${value.replace(/\\/g, "/")}`;
    return options.toFileHref(joined);
  }
  return "";
}

export function resolveViewerNodeMediaSrc(node, options = {}) {
  const source = node?.source || node || {};
  const frontMatter = source?.frontMatter || source?.data || source || {};
  const mediaNode = node?.primary_media_node || frontMatter.primary_media_node || source?.primary_media_node || {};
  const mediaFrontMatter = mediaNode?.frontMatter || mediaNode?.data || mediaNode || {};
  const candidates = [
    node?.media_src,
    node?.image,
    node?.thumbnail,
    // Precomputed absolute file:// URL (resolved against the correct root by the host).
    frontMatter.media_src,
    source?.media_src,
    mediaNode.media_src,
    mediaFrontMatter.media_src,
    // Note: primary_media is a node reference ID, not a file path — intentionally excluded
    mediaNode.image,
    mediaNode.file,
    mediaNode.thumbnail,
    mediaNode.url,
    mediaNode.source_url,
    mediaNode.asset,
    mediaNode.asset_path,
    mediaFrontMatter.image,
    mediaFrontMatter.file,
    mediaFrontMatter.thumbnail,
    mediaFrontMatter.url,
    mediaFrontMatter.source_url,
    mediaFrontMatter.asset,
    mediaFrontMatter.asset_path,
    source?.image,
    frontMatter.image,
    frontMatter.asset,
    frontMatter.asset_path,
    source?.asset,
    source?.asset_path,
    source?.file,
    frontMatter.file
  ].filter(Boolean);
  for (const candidate of candidates) {
    const resolved = resolveViewerMediaCandidate(candidate, options);
    if (resolved) return resolved;
  }
  return "";
}
