import {
  buildViewerGraphCaption,
  buildViewerGraphStageMarkup,
  buildViewerGraphModel,
  fitViewerGraphViewport,
  normalizeViewerCanvasSize
} from "./browser.js";

export const DEFAULT_VIEWER_GRAPH_VIEWPORT = Object.freeze({ x: 0, y: 0, scale: 1 });
export const DEFAULT_VIEWER_GRAPH_FIT_OPTIONS = Object.freeze({
  padding: 86,
  maxScale: 1.45,
  minScale: 0.66
});
export const DEFAULT_VIEWER_LOGICAL_CANVAS_SIZE = Object.freeze({
  width: 1440,
  height: 960
});

export function measureViewerCanvasSize(element, options = {}) {
  const logical = options.logicalCanvasSize && typeof options.logicalCanvasSize === "object"
    ? options.logicalCanvasSize
    : DEFAULT_VIEWER_LOGICAL_CANVAS_SIZE;
  return normalizeViewerCanvasSize({
    width: Number(logical.width) || options.fallbackWidth || 900,
    height: Number(logical.height) || options.fallbackHeight || 620
  }, options);
}

export function fitViewerShellViewport(nodes = [], canvasSize = {}, options = {}) {
  if (!Array.isArray(nodes) || !nodes.length) return { ...DEFAULT_VIEWER_GRAPH_VIEWPORT };
  const size = normalizeViewerCanvasSize(canvasSize, options);
  const fit = {
    ...DEFAULT_VIEWER_GRAPH_FIT_OPTIONS,
    ...(options.fitOptions && typeof options.fitOptions === "object" ? options.fitOptions : {})
  };
  return fitViewerGraphViewport(nodes, {
    padding: Number(options.padding || fit.padding),
    width: size.width,
    height: size.height,
    viewportPaddingLeft: Number(options.viewportPaddingLeft || 0),
    viewportPaddingRight: Number(options.viewportPaddingRight || 0),
    viewportPaddingTop: Number(options.viewportPaddingTop || 0),
    viewportPaddingBottom: Number(options.viewportPaddingBottom || 0),
    maxScale: Number(options.maxScale || fit.maxScale),
    minScale: Number(options.minScale || fit.minScale)
  });
}

export function buildViewerGraphFrame(graphModel = {}, viewport, options = {}) {
  const caption = options.caption || buildViewerGraphCaption(graphModel, {
    findTitleById: options.findTitleById,
    dense: options.dense,
    maxIncident: options.maxIncident
  });
  const scene = buildViewerGraphStageMarkup(graphModel, {
    viewport,
    width: options.width,
    height: options.height,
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
  const captionClass = String(options.captionClass || "graph-caption");
  const captionMarkup = `<div class="${captionClass}">${caption}</div>`;
  return {
    caption,
    sceneMarkup: scene.markup,
    captionMarkup,
    markup: `${scene.markup}${captionMarkup}`
  };
}

export function buildViewerGraphPresentation(allNodes = [], allEdges = [], options = {}) {
  const canvasSize = normalizeViewerCanvasSize({
    width: options.width,
    height: options.height
  });
  const { visible, graph } = buildViewerGraphModel(allNodes, allEdges, {
    focusId: options.focusId || "",
    maxDepth: Number(options.maxDepth || 1),
    exhaustive: Boolean(options.exhaustive),
    enabledTypes: options.enabledTypes,
    enabledMediaTypes: options.enabledMediaTypes,
    enabledRelationshipTypes: options.enabledRelationshipTypes,
    enabledSubtypes: options.enabledSubtypes,
    registry: options.registry,
    width: canvasSize.width,
    height: canvasSize.height,
    viewportPaddingLeft: Number(options.viewportPaddingLeft || 0),
    viewportPaddingRight: Number(options.viewportPaddingRight || 0),
    viewportPaddingTop: Number(options.viewportPaddingTop || 0),
    viewportPaddingBottom: Number(options.viewportPaddingBottom || 0),
    edgeScore: options.edgeScore,
    nodeFilter: options.nodeFilter,
    edgeFilter: options.edgeFilter,
    maxNeighborsPerNode: options.maxNeighborsPerNode,
    highDegreeThreshold: options.highDegreeThreshold,
    clampToViewport: options.clampToViewport,
    clusterVirtualNodeCount: options.clusterVirtualNodeCount,
    clusterDenseThreshold: options.clusterDenseThreshold,
    clusterDenseSpacing: options.clusterDenseSpacing,
    clusterDenseRingStep: options.clusterDenseRingStep,
    clusterPadding: options.clusterPadding,
    clusterPasses: options.clusterPasses,
    clusterFinalPadding: options.clusterFinalPadding,
    clusterFinalPasses: options.clusterFinalPasses,
    denseLabelNodeLimit: options.denseLabelNodeLimit,
    denseLabelDistanceLimit: options.denseLabelDistanceLimit,
    denseLabelMaxVisible: options.denseLabelMaxVisible,
    preserveDenseLabels: options.preserveDenseLabels,
    labelForEdge: options.labelForEdge
  });
  const frame = buildViewerGraphFrame(graph, options.viewport, {
    width: canvasSize.width,
    height: canvasSize.height,
    ariaLabel: options.ariaLabel,
    findTitleById: options.findTitleById,
    dense: options.dense,
    maxIncident: options.maxIncident,
    stagedReveal: options.stagedReveal,
    surfaceClass: options.surfaceClass,
    captionClass: options.captionClass,
    travelMarkup: options.travelMarkup,
    labelForEdge: options.labelForEdge,
    mediaSrcForNode: options.mediaSrcForNode,
    iconSrcForNode: options.iconSrcForNode,
    edgeScope: options.edgeScope,
    edgeLabels: options.edgeLabels,
    maxRenderedEdgesPerHub: options.maxRenderedEdgesPerHub
  });
  return {
    visible,
    graph,
    frame,
    canvasSize
  };
}

export function buildViewerGraphPresentationState(allNodes = [], allEdges = [], options = {}) {
  const canvasSize = normalizeViewerCanvasSize(options.canvasSize || {}, options.canvasOptions || {});
  const { visible, graph } = buildViewerGraphModel(allNodes, allEdges, {
    focusId: options.focusId || "",
    maxDepth: Number(options.maxDepth || 1),
    exhaustive: options.exhaustive !== false,
    enabledTypes: options.enabledTypes,
    enabledMediaTypes: options.enabledMediaTypes,
    enabledRelationshipTypes: options.enabledRelationshipTypes,
    enabledSubtypes: options.enabledSubtypes,
    registry: options.registry,
    width: canvasSize.width,
    height: canvasSize.height,
    viewportPaddingLeft: Number(options.viewportPaddingLeft || 0),
    viewportPaddingRight: Number(options.viewportPaddingRight || 0),
    viewportPaddingTop: Number(options.viewportPaddingTop || 0),
    viewportPaddingBottom: Number(options.viewportPaddingBottom || 0),
    edgeScore: options.edgeScore,
    nodeFilter: options.nodeFilter,
    edgeFilter: options.edgeFilter,
    maxNeighborsPerNode: options.maxNeighborsPerNode,
    highDegreeThreshold: options.highDegreeThreshold,
    clampToViewport: options.clampToViewport,
    labelForEdge: options.labelForEdge
  });
  const viewport = options.viewport || fitViewerShellViewport(graph.nodes, canvasSize, {
    padding: options.padding,
    maxScale: options.maxScale,
    minScale: options.minScale,
    fitOptions: options.fitOptions,
    viewportPaddingLeft: options.viewportPaddingLeft,
    viewportPaddingRight: options.viewportPaddingRight,
    viewportPaddingTop: options.viewportPaddingTop,
    viewportPaddingBottom: options.viewportPaddingBottom
  });
  const frame = buildViewerGraphFrame(graph, viewport, {
    width: canvasSize.width,
    height: canvasSize.height,
    ariaLabel: options.ariaLabel,
    findTitleById: options.findTitleById,
    dense: options.dense,
    maxIncident: options.maxIncident,
    stagedReveal: options.stagedReveal,
    surfaceClass: options.surfaceClass,
    captionClass: options.captionClass,
    travelMarkup: options.travelMarkup,
    labelForEdge: options.labelForEdge,
    mediaSrcForNode: options.mediaSrcForNode,
    iconSrcForNode: options.iconSrcForNode
  });
  return {
    visible,
    graph,
    viewport,
    frame,
    canvasSize
  };
}
