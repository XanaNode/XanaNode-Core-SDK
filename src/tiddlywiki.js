import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { buildSubstrate, filterSubstrateForSharing } from "./build.js";
import { analyzeTextIntake } from "./intake.js";
import { initSubstrate } from "./init.js";
import { writeJson, writeMarkdownNode } from "./io.js";
import { protocolIdFor, relationshipIdFor, slugify, uniqueStrings } from "./ids.js";
import { loadSubstratePack } from "./packs.js";
import { getViewerTrailPlaylistNodeIds, nodeSubtypeValues } from "./viewer-engine.js";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readMaybeGzipJson(filePath) {
  const buffer = fs.readFileSync(filePath);
  const utf8 = buffer.toString("utf8").trimStart();
  if (utf8.startsWith("{") || utf8.startsWith("[")) return JSON.parse(utf8);
  return JSON.parse(gunzipSync(buffer).toString("utf8"));
}

function maybeReadArchiveAssets(sourcePath) {
  if (!sourcePath || !fs.existsSync(sourcePath)) return new Map();
  try {
    const parsed = readMaybeGzipJson(sourcePath);
    if (!isPlainObject(parsed) || !Array.isArray(parsed.files)) return new Map();
    const assets = new Map();
    for (const entry of parsed.files) {
      const relative = String(entry?.path || "").replace(/\\/g, "/");
      if (!relative || relative.endsWith(".json") || relative.endsWith(".jsonl")) continue;
      const encoding = entry?.encoding === "base64" ? "base64" : "utf8";
      assets.set(relative, Buffer.from(entry?.content || "", encoding));
    }
    return assets;
  } catch {
    return new Map();
  }
}

function inferMimeType(filePath = "") {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".pdf") return "application/pdf";
  return "application/octet-stream";
}

function normalizeSubstrateLike(input = {}) {
  return {
    manifest: input.manifest || {},
    protocolNodes: Array.isArray(input.protocolNodes) ? input.protocolNodes : Array.isArray(input.nodes) ? input.nodes : [],
    relationships: Array.isArray(input.relationships) ? input.relationships : [],
    fragments: Array.isArray(input.fragments) ? input.fragments : [],
    suggestions: Array.isArray(input.suggestions) ? input.suggestions : [],
    applied_suggestions: Array.isArray(input.applied_suggestions) ? input.applied_suggestions : [],
    validation: input.validation || { valid: true, errors: [], warnings: [] }
  };
}

function findNodeAssetPath(node = {}) {
  return [
    node.asset_path,
    node.asset,
    node.assetPath,
    node.source_snapshot?.asset_path,
    node.source_snapshot?.path
  ].find(Boolean) || "";
}

function titleFromProtocolId(protocolId = "") {
  const clean = String(protocolId || "").split(":").slice(1).join(":");
  return clean || protocolId || "Untitled";
}

function ensureUniqueTitle(baseTitle = "Untitled", seen = new Map()) {
  const normalized = String(baseTitle || "Untitled").trim() || "Untitled";
  const count = seen.get(normalized) || 0;
  seen.set(normalized, count + 1);
  if (count === 0) return normalized;
  // `[[Title [2]]]` closes a TiddlyWiki link at the first `]]` sequence.
  // Parentheses keep overloaded or otherwise colliding display titles valid
  // as both tiddler titles and transclusion/link targets.
  return `${normalized} (${count + 1})`;
}

function asciiSafeTiddlyTitle(title = "") {
  return String(title || "")
    .replace(/\u00E2\u20AC\u201D/g, "-")
    .replace(/\u00E2\u20AC\u201C/g, "-")
    .replace(/\u00E2\u20AC\u2122/g, "'")
    .replace(/\u00E2\u20AC\u02DC/g, "'")
    .replace(/\u00E2\u20AC\u0153/g, "\"")
    .replace(/\u00E2\u20AC\u009D/g, "\"")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, "\"")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00B7/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function tiddlyDisplayTitle(node = {}, duplicateTitles = new Set()) {
  const originalTitle = String(node.title || titleFromProtocolId(node.id)).trim() || "Untitled";
  const title = asciiSafeTiddlyTitle(originalTitle) || "Untitled";
  if (!duplicateTitles.has(originalTitle) || !node.signature) return title;
  // Overloads are distinct code symbols. Show the literal signature in the
  // tiddler title rather than an opaque numeric suffix, which makes both the
  // distinction and links from their parent API immediately understandable.
  return asciiSafeTiddlyTitle(`${title} - ${String(node.signature).replace(/;\s*$/, "")}`);
}

function buildRelationshipIndexes(nodes = [], relationships = []) {
  const incoming = new Map();
  const outgoing = new Map();
  for (const node of nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }
  for (const relationship of relationships) {
    if (outgoing.has(relationship.source)) outgoing.get(relationship.source).push(relationship);
    if (incoming.has(relationship.target)) incoming.get(relationship.target).push(relationship);
  }
  return { incoming, outgoing };
}

function buildTrailNavigationByNode(nodes = []) {
  const navigationByNode = new Map();
  for (const trail of nodes) {
    if (trail.type !== "trail") continue;
    const playlist = getViewerTrailPlaylistNodeIds(trail, { allNodes: nodes });
    for (let index = 0; index < playlist.length; index += 1) {
      const nodeId = playlist[index];
      const entries = navigationByNode.get(nodeId) || [];
      entries.push({
        trailId: trail.id,
        previousId: playlist[index - 1] || "",
        nextId: playlist[index + 1] || "",
        position: index + 1,
        total: playlist.length
      });
      navigationByNode.set(nodeId, entries);
    }
  }
  return navigationByNode;
}

function stringifyMetadataBlock(lines = []) {
  const filtered = lines.filter(Boolean);
  return filtered.length ? `\n\n---\n${filtered.join("\n")}` : "";
}

const TIDDLY_NODE_FIELD_NAMES = new Set([
  "title", "type", "text", "tags", "list", "caption", "created", "modified", "creator", "modifier"
]);

function stringifyTiddlyFieldValue(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function tiddlyWikiLink(title = "", label = "") {
  const cleanTitle = String(title || "").replace(/\]\]/g, "] ]").trim();
  const cleanLabel = String(label || "").replace(/\]\]/g, "] ]").trim();
  if (!cleanTitle) return "";
  if (cleanLabel && cleanLabel !== cleanTitle) return `[[${cleanLabel}|${cleanTitle}]]`;
  return `[[${cleanTitle}]]`;
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function markdownLinkToWiki(label = "", target = "") {
  const cleanLabel = String(label || "").trim();
  const cleanTarget = String(target || "").trim();
  if (!cleanTarget) return cleanLabel;
  if (/^(https?:|mailto:|file:)/i.test(cleanTarget)) {
    return `[ext[${cleanLabel || cleanTarget}|${cleanTarget}]]`;
  }
  return tiddlyWikiLink(cleanTarget, cleanLabel || cleanTarget);
}

function markdownishToWikiText(text = "") {
  let value = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!value) return "";
  const blocks = [];
  value = value.replace(/```([\w-]+)?\n([\s\S]*?)```/g, (_match, language, code) => {
    const index = blocks.length;
    const className = language ? ` class="language-${String(language).replace(/[^A-Za-z0-9_-]/g, "")}"` : "";
    blocks.push(`<pre><code${className}>${escapeHtml(String(code || "").replace(/\n$/, ""))}</code></pre>`);
    return `\u0000BLOCK${index}\u0000`;
  });
  value = value
    .replace(/^######\s+(.+)$/gm, "!!!!!! $1")
    .replace(/^#####\s+(.+)$/gm, "!!!!! $1")
    .replace(/^####\s+(.+)$/gm, "!!!! $1")
    .replace(/^###\s+(.+)$/gm, "!!! $1")
    .replace(/^##\s+(.+)$/gm, "!! $1")
    .replace(/^#\s+(.+)$/gm, "! $1")
    .replace(/^\s*[-+]\s+/gm, "* ")
    .replace(/^\s*(\d+)\.\s+/gm, "# ")
    .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_match, label, target) => markdownLinkToWiki(label, target))
    .replace(/\*\*([^*\n][\s\S]*?[^*\n])\*\*/g, "''$1''")
    .replace(/__([^_\n][\s\S]*?[^_\n])__/g, "''$1''")
    .replace(/`([^`\n]+)`/g, "{{{$1}}}");
  value = value.replace(/\u0000BLOCK(\d+)\u0000/g, (_match, index) => blocks[Number(index)] || "");
  return value.trim();
}

function primaryMediaIdsForNode(node = {}, outgoingRelationships = []) {
  return uniqueStrings(outgoingRelationships
    .filter((relationship) => relationship.type === "has_primary_media")
    .map((relationship) => relationship.target)
    .filter(Boolean));
}

function orderedMediaIdsForNode(node = {}, outgoingRelationships = []) {
  return uniqueStrings([
    ...primaryMediaIdsForNode(node, outgoingRelationships),
    node.front_media_id,
    node.back_media_id,
    node.id
  ].filter(Boolean));
}

function buildTrailNavigationMarkup(entries = [], titleById = new Map()) {
  const blocks = entries.map((entry) => {
    const trailTitle = titleById.get(entry.trailId) || titleFromProtocolId(entry.trailId);
    const previousTitle = entry.previousId ? titleById.get(entry.previousId) || titleFromProtocolId(entry.previousId) : "";
    const nextTitle = entry.nextId ? titleById.get(entry.nextId) || titleFromProtocolId(entry.nextId) : "";
    return [
      previousTitle ? tiddlyWikiLink(previousTitle, "< Previous") : "< Previous",
      tiddlyWikiLink(trailTitle, `${trailTitle} (${entry.position} of ${entry.total})`),
      nextTitle ? tiddlyWikiLink(nextTitle, "Next >") : "Next >"
    ].join(" - ");
  });
  return blocks.map((block) => `* ${block}`).join("\n");
}

function attachCanonicalNodeProperties(tiddler, node = {}) {
  // A whole-record snapshot protects properties whose value kinds do not map
  // directly to scalar TiddlyWiki fields. Individual fields keep the useful
  // canonical properties visible and editable in the TiddlyWiki editor.
  tiddler["xananode-properties"] = JSON.stringify(node);
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("xananode-")) continue;
    if (TIDDLY_NODE_FIELD_NAMES.has(key)) {
      tiddler[`xananode-field-${key}`] = stringifyTiddlyFieldValue(value);
      continue;
    }
    tiddler[key] = stringifyTiddlyFieldValue(value);
  }
}

function buildCreditsAndProvenanceSection(node = {}, context = {}) {
  const nodeById = context.nodeById || new Map();
  const frontMedia = nodeById.get(node.front_media_id);
  const backMedia = nodeById.get(node.back_media_id);
  const fields = [
    ["Author", node.author],
    ["Artist", node.artist],
    ["Creator", node.creator],
    ["Source name", node.source_name],
    ["Source URL", node.source_url],
    ["Archive URL", node.archive_url],
    ["License", node.license],
    ["License URL", node.license_url],
    ["Rights status", node.rights_status],
    ["Created date", node.created_date],
    ["Front image source", frontMedia?.source_url],
    ["Back image source", backMedia?.source_url]
  ].filter(([, value]) => value !== undefined && value !== null && String(value).trim());
  if (!fields.length) return "";
  return `! Credits and provenance\n${fields.map(([label, value]) => {
    const text = String(value).trim();
    const rendered = /^https?:\/\//i.test(text) ? `[ext[${text}|${text}]]` : text;
    return `* ''${label}:'' ${rendered}`;
  }).join("\n")}`;
}

function buildNodeTiddlerText(node, context = {}) {
  const {
    titleById = new Map(),
    incoming = new Map(),
    outgoing = new Map(),
    fragments = [],
    assetTitleById = new Map(),
    nodeById = new Map(),
    allNodes = []
  } = context;
  const content = markdownishToWikiText(node.body || node.content || "");
  const summary = markdownishToWikiText(node.summary || "");
  const subtypeValues = nodeSubtypeValues(node);
  const outgoingRelationships = outgoing.get(node.id) || [];
  const outgoingLines = outgoingRelationships.map((relationship) => {
    const targetTitle = titleById.get(relationship.target) || titleFromProtocolId(relationship.target);
    return `* ${relationship.type} -> [[${targetTitle}]]`;
  });
  const incomingLines = (incoming.get(node.id) || []).map((relationship) => {
    const sourceTitle = titleById.get(relationship.source) || titleFromProtocolId(relationship.source);
    return `* [[${sourceTitle}]] -> ${relationship.type}`;
  });
  const fragmentLines = fragments
    .filter((fragment) => fragment.source_node === node.id)
    .slice(0, 24)
    .map((fragment) => `* ${fragment.id}: ${markdownishToWikiText(fragment.text || "")}`);
  const playlistIds = getViewerTrailPlaylistNodeIds(node, { allNodes });
  const playlistLines = playlistIds
    .map((id, index) => {
      const playlistTitle = titleById.get(id) || titleFromProtocolId(id);
      return `# ${tiddlyWikiLink(playlistTitle)}`;
    });
  const trailNavigationLines = buildTrailNavigationMarkup(context.trailNavigation || [], titleById);
  const metadata = stringifyMetadataBlock([
    `Protocol ID: ${node.id}`,
    `Type: ${node.type}`,
    subtypeValues.length ? `Subtypes: ${subtypeValues.join(", ")}` : "",
    node.namespace ? `Namespace: ${node.namespace}` : "",
    node.rights_status ? `Rights status: ${node.rights_status}` : "",
    node.license ? `License: ${node.license}` : ""
  ]);

  const sections = [];
  if (summary && (!content || summary !== content)) sections.push(summary);
  if (content) sections.push(content);
  const creditsAndProvenance = buildCreditsAndProvenanceSection(node, { nodeById });
  if (creditsAndProvenance) sections.push(creditsAndProvenance);
  const mediaAssetTitles = orderedMediaIdsForNode(node, outgoingRelationships)
    .map((id) => assetTitleById.get(id))
    .filter(Boolean);
  if (mediaAssetTitles.length) {
    sections.push(`! Images\n${mediaAssetTitles.map((title) => `[img width=640 [${title}]]`).join("\n")}`);
  }
  if (trailNavigationLines) {
    sections.push(`! Trails\n${trailNavigationLines}`);
  }
  if (playlistLines.length) {
    sections.push(`! Trail Playlist\n${playlistLines.join("\n")}`);
  }
  if (outgoingLines.length) {
    const allContainment = outgoingRelationships.every((relationship) => relationship.type === "contains");
    if (allContainment && outgoingLines.length > 24) {
      sections.push(`! Outgoing Relationships\n* Contains ${outgoingLines.length} records. Use the ordered trail to browse the collection.`);
    } else {
      sections.push(`! Outgoing Relationships\n${outgoingLines.join("\n")}`);
    }
  }
  if (incomingLines.length) sections.push(`! Incoming Relationships\n${incomingLines.join("\n")}`);
  if (fragmentLines.length) sections.push(`! Fragments\n${fragmentLines.join("\n")}`);
  const body = sections.filter(Boolean).join("\n\n").trim();
  return `${body}${metadata}`.trim();
}

function buildManifestTiddlers(substrate, nodeTitles = []) {
  const manifestJson = JSON.stringify(substrate.manifest || {}, null, 2);
  const bundleJson = JSON.stringify({
    manifest: substrate.manifest || {},
    counts: {
      nodes: substrate.protocolNodes.length,
      relationships: substrate.relationships.length,
      fragments: substrate.fragments.length
    }
  }, null, 2);
  return [
    {
      title: "$:/xananode/substrate",
      type: "application/json",
      text: manifestJson,
      tags: ["XanaNode", "System", "Manifest"],
      "xananode-record-kind": "manifest"
    },
    {
      title: "$:/xananode/index",
      type: "application/json",
      text: bundleJson,
      list: nodeTitles,
      tags: ["XanaNode", "System", "Index"],
      "xananode-record-kind": "index"
    }
  ];
}

function buildTiddlyWikiUiTiddlers(substrate, context = {}) {
  const { titleById = new Map(), trailNavigationByNode = new Map() } = context;
  const manifestName = String(substrate.manifest?.name || substrate.manifest?.id || "XanaNode Export").trim();
  const trailTitles = (substrate.protocolNodes || [])
    .filter((node) => node.type === "trail")
    .map((node) => titleById.get(node.id))
    .filter(Boolean);
  const browseTitles = (substrate.protocolNodes || [])
    .filter((node) => node.type !== "trail" && node.type !== "media" && node.type !== "relationship")
    .map((node) => titleById.get(node.id))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const defaultTitles = ["XanaNode Home", ...trailTitles.slice(0, 1)];
  const homeText = [
    `! ${manifestName}`,
    "",
    "This TiddlyWiki import includes XanaNode view templates, trail navigation, embedded assets, and startup configuration.",
    "",
    "!! Trails",
    trailTitles.length
      ? trailTitles.slice().sort((a, b) => a.localeCompare(b)).map((title) => `* ${tiddlyWikiLink(title)}`).join("\n")
      : "No trail tiddlers were exported.",
    "",
    "!! Browse",
    browseTitles.length
      ? browseTitles.slice(0, 200).map((title) => `* ${tiddlyWikiLink(title)}`).join("\n")
      : "No protocol-node tiddlers were exported."
  ].join("\n");

  return [
    {
      title: "XanaNode Home",
      type: "text/vnd.tiddlywiki",
      text: homeText,
      tags: ["XanaNode", "System"],
      "xananode-record-kind": "ui"
    },
    {
      title: "$:/DefaultTiddlers",
      type: "text/vnd.tiddlywiki",
      text: defaultTitles.map((title) => `[[${title}]]`).join(" "),
      tags: ["XanaNode", "System"],
      "xananode-record-kind": "ui"
    },
    {
      title: "$:/StoryList",
      type: "text/vnd.tiddlywiki",
      text: "",
      list: defaultTitles,
      tags: ["XanaNode", "System"],
      "xananode-record-kind": "ui"
    },
    {
      title: "$:/xananode/trails",
      type: "application/json",
      text: JSON.stringify({
        trails: trailTitles,
        navigation_nodes: trailNavigationByNode.size
      }, null, 2),
      tags: ["XanaNode", "System"],
      "xananode-record-kind": "ui"
    },
    {
      title: "XanaNode Trail Previous Button",
      type: "text/vnd.tiddlywiki",
      text: [
        "<$list filter=\"[<currentTiddler>has[xananode-trail-previous]]\">",
        "<$button class=<<tv-config-toolbar-class>> to={{!!xananode-trail-previous}} tooltip={{!!xananode-trail-previous-tooltip}} aria-label={{!!xananode-trail-previous-tooltip}}>",
        "&lt;",
        "</$button>",
        "</$list>"
      ].join("\n"),
      tags: ["$:/tags/ViewToolbar", "XanaNode", "System"],
      caption: "previous trail item",
      condition: "[<currentTiddler>has[xananode-trail-previous]]",
      description: "Navigate to the previous item in the XanaNode trail",
      "list-before": "$:/core/ui/Buttons/fold",
      "toolbar-priority": "890",
      "xananode-record-kind": "ui"
    },
    {
      title: "XanaNode Trail Next Button",
      type: "text/vnd.tiddlywiki",
      text: [
        "<$list filter=\"[<currentTiddler>has[xananode-trail-next]]\">",
        "<$button class=<<tv-config-toolbar-class>> to={{!!xananode-trail-next}} tooltip={{!!xananode-trail-next-tooltip}} aria-label={{!!xananode-trail-next-tooltip}}>",
        "&gt;",
        "</$button>",
        "</$list>"
      ].join("\n"),
      tags: ["$:/tags/ViewToolbar", "XanaNode", "System"],
      caption: "next trail item",
      condition: "[<currentTiddler>has[xananode-trail-next]]",
      description: "Navigate to the next item in the XanaNode trail",
      "list-after": "XanaNode Trail Previous Button",
      "toolbar-priority": "891",
      "xananode-record-kind": "ui"
    },
    {
      title: "$:/config/ViewToolbarButtons/Visibility/XanaNode Trail Previous Button",
      type: "text/plain",
      text: "show",
      tags: ["XanaNode", "System"],
      "xananode-record-kind": "ui"
    },
    {
      title: "$:/config/ViewToolbarButtons/Visibility/XanaNode Trail Next Button",
      type: "text/plain",
      text: "show",
      tags: ["XanaNode", "System"],
      "xananode-record-kind": "ui"
    },
    {
      title: "$:/xananode/ui/Stylesheet",
      type: "text/css",
      text: [
        ".xananode-trail-nav { margin: 1em 0; padding: .75em 1em; border-left: 4px solid #5778d8; background: #f6f8ff; }",
        ".xananode-trail-nav-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5em 1em; }",
        ".xananode-trail-nav-links { display: flex; gap: .75em; }",
        ".xananode-trail-nav-muted { color: #777; }",
        ".xananode-trail-nav-position { color: #555; }",
        ".xananode-trail-playlist { padding-left: 1.5em; }"
      ].join("\n"),
      tags: ["$:/tags/Stylesheet", "XanaNode", "System"],
      "xananode-record-kind": "ui"
    }
  ];
}

function resolveAssetBuffer(node = {}, options = {}) {
  const assetPath = String(findNodeAssetPath(node) || "").replace(/\\/g, "/");
  if (!assetPath) return null;
  if (options.archiveAssets instanceof Map && options.archiveAssets.has(assetPath)) {
    return { assetPath, buffer: options.archiveAssets.get(assetPath) };
  }
  const assetRoots = [options.assetBaseDir, options.sourceRoot].filter(Boolean);
  for (const root of assetRoots) {
    const candidate = path.resolve(root, assetPath);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { assetPath, buffer: fs.readFileSync(candidate) };
    }
  }
  return null;
}

export function buildTiddlyWikiTiddlers(substrateLike = {}, options = {}) {
  const substrate = normalizeSubstrateLike(substrateLike);
  const nodes = substrate.protocolNodes || [];
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const relationships = substrate.relationships || [];
  const { incoming, outgoing } = buildRelationshipIndexes(nodes, relationships);
  const seenTitles = new Map();
  const titleById = new Map();
  const titleCounts = new Map();
  for (const node of nodes) {
    const title = String(node.title || titleFromProtocolId(node.id)).trim() || "Untitled";
    titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
  }
  const duplicateTitles = new Set([...titleCounts].filter(([, count]) => count > 1).map(([title]) => title));
  for (const node of nodes) {
    const resolved = ensureUniqueTitle(tiddlyDisplayTitle(node, duplicateTitles), seenTitles);
    titleById.set(node.id, resolved);
  }
  const assetTitleById = new Map();
  for (const node of nodes) {
    if (!findNodeAssetPath(node)) continue;
    assetTitleById.set(node.id, ensureUniqueTitle(`Asset: ${titleById.get(node.id)}`, seenTitles));
  }
  const trailNavigationByNode = buildTrailNavigationByNode(nodes);

  const tiddlers = [];
  const assetTiddlers = [];
  const warnings = [];

  for (const node of nodes) {
    const title = titleById.get(node.id);
    const subtypeValues = nodeSubtypeValues(node);
    const tags = [
      "XanaNode",
      "Protocol Node",
      String(node.type || "node"),
      node.type === "trail" ? "XanaNode Trail" : "",
      ...subtypeValues.map((subtype) => `subtype:${subtype}`),
      ...(Array.isArray(node.tags) ? node.tags : [])
    ].filter(Boolean);
    const nativeTags = uniqueStrings(tags.map((tag) => String(tag || "").trim()).filter(Boolean));
    const trailPlaylist = getViewerTrailPlaylistNodeIds(node, { allNodes: nodes });
    const outgoingRelationships = outgoing.get(node.id) || [];
    const primaryMediaTitles = primaryMediaIdsForNode(node, outgoingRelationships)
      .map((id) => assetTitleById.get(id) || titleById.get(id))
      .filter(Boolean);
    const trailNavigation = trailNavigationByNode.get(node.id) || [];
    const tiddler = {
      title,
      type: "text/vnd.tiddlywiki",
      text: buildNodeTiddlerText(node, {
        titleById,
        incoming,
        outgoing,
        fragments: substrate.fragments,
        assetTitleById,
        nodeById,
        allNodes: nodes,
        trailNavigation
      }),
      tags: nativeTags,
      list: trailPlaylist.map((id) => titleById.get(id)).filter(Boolean),
      caption: String(node.summary || "").trim() || title,
      "xananode-id": node.id,
      "xananode-type": node.type || "",
      "xananode-namespace": String(node.id || "").split(":")[0] || "",
      "xananode-subtypes": subtypeValues.join(","),
      "xananode-summary": String(node.summary || ""),
      "xananode-record-kind": "node"
    };
    if (primaryMediaTitles.length) tiddler["xananode-primary-media"] = primaryMediaTitles[0];
    if (trailNavigation.length) {
      tiddler["xananode-trails"] = trailNavigation
        .map((entry) => titleById.get(entry.trailId) || titleFromProtocolId(entry.trailId))
        .filter(Boolean);
      tiddler["xananode-trail-navigation"] = buildTrailNavigationMarkup(trailNavigation, titleById);
      const primaryTrailNavigation = trailNavigation[0];
      const primaryTrailTitle = titleById.get(primaryTrailNavigation.trailId) || titleFromProtocolId(primaryTrailNavigation.trailId);
      tiddler["xananode-trail-current"] = primaryTrailTitle;
      tiddler["xananode-trail-position"] = String(primaryTrailNavigation.position);
      tiddler["xananode-trail-total"] = String(primaryTrailNavigation.total);
      if (primaryTrailNavigation.previousId) {
        const previousTitle = titleById.get(primaryTrailNavigation.previousId) || titleFromProtocolId(primaryTrailNavigation.previousId);
        tiddler["xananode-trail-previous"] = previousTitle;
        tiddler["xananode-trail-previous-tooltip"] = `Previous in ${primaryTrailTitle}: ${previousTitle}`;
      }
      if (primaryTrailNavigation.nextId) {
        const nextTitle = titleById.get(primaryTrailNavigation.nextId) || titleFromProtocolId(primaryTrailNavigation.nextId);
        tiddler["xananode-trail-next"] = nextTitle;
        tiddler["xananode-trail-next-tooltip"] = `Next in ${primaryTrailTitle}: ${nextTitle}`;
      }
    }
    attachCanonicalNodeProperties(tiddler, node);
    const assetInfo = resolveAssetBuffer(node, options);
    if (assetInfo) {
      const assetTitle = assetTitleById.get(node.id);
      tiddler["xananode-asset-tiddler"] = assetTitle;
      tiddler["xananode-asset-path"] = assetInfo.assetPath;
      assetTiddlers.push({
        title: assetTitle,
        type: node.mime_type || inferMimeType(assetInfo.assetPath),
        text: assetInfo.buffer.toString("base64"),
        tags: ["XanaNode", "Asset", String(node.type || "node")],
        "xananode-owner-id": node.id,
        "xananode-asset-path": assetInfo.assetPath,
        "xananode-record-kind": "asset"
      });
    } else if (findNodeAssetPath(node)) {
      warnings.push({
        kind: "missing_tiddlywiki_asset",
        node: node.id,
        asset_path: findNodeAssetPath(node)
      });
    }
    tiddlers.push(tiddler);
  }

  for (const relationship of relationships) {
    const sourceTitle = titleById.get(relationship.source) || titleFromProtocolId(relationship.source);
    const targetTitle = titleById.get(relationship.target) || titleFromProtocolId(relationship.target);
    tiddlers.push({
      title: ensureUniqueTitle(`Relationship: ${sourceTitle} -> ${relationship.type} -> ${targetTitle}`, seenTitles),
      type: "application/json",
      text: JSON.stringify(relationship, null, 2),
      tags: ["XanaNode", "Relationship", relationship.type || "related_to"],
      caption: `${sourceTitle} ${relationship.type} ${targetTitle}`,
      "xananode-id": relationship.id,
      "xananode-record-kind": "relationship"
    });
  }

  tiddlers.push(...buildManifestTiddlers(substrate, [...titleById.values()]));
  tiddlers.push(...buildTiddlyWikiUiTiddlers(substrate, { titleById, trailNavigationByNode }));
  tiddlers.push(...assetTiddlers);

  return {
    manifest: substrate.manifest || {},
    tiddlers,
    warnings
  };
}

export async function resolveTiddlyWikiProjectionSource(source, options = {}) {
  const sourcePath = path.resolve(source || ".");
  const inputMode = options.inputMode || "auto";
  const includeDrafts = options.includeDrafts === true;
  // TiddlyWiki export is a local artifact, not a publishing operation. Keep
  // locally held nodes by default; callers can still explicitly request a
  // shareable-only projection with `includePrivate: false`.
  const includePrivate = options.includePrivate !== false;

  if (!fs.existsSync(sourcePath)) {
    throw new Error(`TiddlyWiki projection source does not exist: ${sourcePath}`);
  }

  const stat = fs.statSync(sourcePath);
  const archiveAssets = stat.isFile() ? maybeReadArchiveAssets(sourcePath) : new Map();

  if (stat.isFile()) {
    const loaded = loadSubstratePack(sourcePath, {});
    if (loaded.errors?.length) throw new Error(loaded.errors.map((error) => error.message || error.kind).join("; "));
    return {
      sourcePath,
      mode: "portable",
      assetBaseDir: path.dirname(sourcePath),
      archiveAssets,
      substrate: normalizeSubstrateLike({
        manifest: loaded.manifest,
        nodes: loaded.nodes,
        relationships: loaded.relationships
      })
    };
  }

  // A directory is an authored substrate, whether its nodes originate in
  // Markdown or direct protocol JSON. Building it materializes node-owned
  // relationships, applies canonical body normalization, and preserves the
  // same graph that Scribe displays. `portable` remains available explicitly
  // for pre-built packs and interchange artifacts.
  if (inputMode !== "portable") {
    const built = filterSubstrateForSharing(await buildSubstrate(sourcePath, {
      includeDrafts,
      includePrivate
    }), { includePrivate });
    return {
      sourcePath,
      mode: "authored",
      assetBaseDir: sourcePath,
      archiveAssets,
      substrate: built
    };
  }

  const loaded = loadSubstratePack(sourcePath, {});
  if (loaded.errors?.length) throw new Error(loaded.errors.map((error) => error.message || error.kind).join("; "));
  return {
    sourcePath,
    mode: "portable",
    assetBaseDir: sourcePath,
    archiveAssets,
    substrate: normalizeSubstrateLike({
      manifest: loaded.manifest,
      nodes: loaded.nodes,
      relationships: loaded.relationships
    })
  };
}

export async function writeTiddlyWikiArtifacts(source, outDir, options = {}) {
  const resolved = await resolveTiddlyWikiProjectionSource(source, options);
  const projection = buildTiddlyWikiTiddlers(resolved.substrate, {
    assetBaseDir: resolved.assetBaseDir,
    sourceRoot: resolved.sourcePath,
    archiveAssets: resolved.archiveAssets
  });
  const outputDir = path.resolve(outDir);
  fs.mkdirSync(outputDir, { recursive: true });
  const outputFile = path.join(outputDir, options.fileName || "xananode-tiddlers.json");
  fs.writeFileSync(outputFile, JSON.stringify(projection.tiddlers, null, 2));
  const reportFile = path.join(outputDir, "xananode-tiddlywiki-report.json");
  fs.writeFileSync(reportFile, JSON.stringify({
    generated_at: new Date().toISOString(),
    source: resolved.sourcePath,
    mode: resolved.mode,
    manifest: projection.manifest,
    counts: {
      tiddlers: projection.tiddlers.length,
      warnings: projection.warnings.length
    },
    warnings: projection.warnings
  }, null, 2));
  return {
    ...projection,
    outputFile,
    reportFile,
    sourcePath: resolved.sourcePath,
    mode: resolved.mode
  };
}

function canonicalNodeTypes() {
  return new Set([
    "person",
    "concept",
    "claim",
    "source",
    "essay",
    "observation",
    "media",
    "event",
    "place",
    "organization",
    "project",
    "technology",
    "publication",
    "community",
    "relationship",
    "revision",
    "trail",
    "schema",
    "fragment",
    "question",
    "response",
    "knowledge_gap",
    "hypothesis",
    "problem",
    "item"
  ]);
}

function readTiddlyWikiExport(filePath) {
  const parsed = readMaybeGzipJson(filePath);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.tiddlers)) return parsed.tiddlers;
  if (Array.isArray(parsed?.value)) return parsed.value;
  throw new Error(`TiddlyWiki import source must be a JSON array of tiddlers: ${filePath}`);
}

function readManifestFromTiddlers(tiddlers = []) {
  const manifestTiddler = tiddlers.find((entry) => entry?.title === "$:/xananode/substrate");
  if (!manifestTiddler?.text) return null;
  try {
    const parsed = JSON.parse(String(manifestTiddler.text));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const TIDDLY_TYPE_ALIASES = new Map([
  ["person", "person"],
  ["people", "person"],
  ["character", "person"],
  ["characters", "person"],
  ["biography", "person"],
  ["biographical", "person"],
  ["author", "person"],
  ["authors", "person"],
  ["writer", "person"],
  ["writers", "person"],
  ["book", "publication"],
  ["books", "publication"],
  ["novel", "publication"],
  ["novels", "publication"],
  ["publication", "publication"],
  ["publications", "publication"],
  ["article", "publication"],
  ["articles", "publication"],
  ["essay", "essay"],
  ["essays", "essay"],
  ["paper", "source"],
  ["papers", "source"],
  ["source", "source"],
  ["sources", "source"],
  ["website", "source"],
  ["web", "source"],
  ["archive", "source"],
  ["archives", "source"],
  ["organization", "organization"],
  ["organisation", "organization"],
  ["company", "organization"],
  ["institution", "organization"],
  ["foundation", "organization"],
  ["community", "community"],
  ["fandom", "community"],
  ["group", "community"],
  ["place", "place"],
  ["location", "place"],
  ["event", "event"],
  ["events", "event"],
  ["project", "project"],
  ["projects", "project"],
  ["repo", "project"],
  ["repository", "project"],
  ["software", "technology"],
  ["technology", "technology"],
  ["hardware", "technology"],
  ["app", "technology"],
  ["application", "technology"],
  ["tool", "technology"],
  ["question", "question"],
  ["questions", "question"],
  ["response", "response"],
  ["answer", "response"],
  ["claim", "claim"],
  ["claims", "claim"],
  ["observation", "observation"],
  ["observations", "observation"],
  ["trail", "trail"],
  ["playlist", "trail"],
  ["sequence", "trail"],
  ["path", "trail"],
  ["schema", "schema"],
  ["media", "source"],
  ["image", "source"],
  ["images", "source"],
  ["photo", "source"],
  ["photograph", "source"],
  ["video", "source"],
  ["audio", "source"],
  ["file", "source"],
  ["files", "source"]
]);

const TIDDLY_SUBTYPE_ALIASES = new Map([
  ["author", "writer"],
  ["writer", "writer"],
  ["novel", "novel"],
  ["book", "book"],
  ["article", "article"],
  ["essay", "essay"],
  ["website", "website"],
  ["archive", "archive"],
  ["repository", "git_repository"],
  ["repo", "git_repository"],
  ["image", "image"],
  ["photo", "image"],
  ["photograph", "image"],
  ["video", "video"],
  ["audio", "audio"],
  ["document", "document"],
  ["paper", "paper"],
  ["radio", "radio_series"],
  ["tv", "television_series"],
  ["television", "television_series"],
  ["documentary", "documentary"],
  ["playlist", "introductory"],
  ["sequence", "introductory"]
]);

function canonicalTypeAlias(value = "") {
  const normalized = slugify(value, "").replace(/-/g, "_");
  return TIDDLY_TYPE_ALIASES.get(normalized) || "";
}

function canonicalSubtypeAlias(value = "") {
  const normalized = slugify(value, "").replace(/-/g, "_");
  return TIDDLY_SUBTYPE_ALIASES.get(normalized) || normalized || "";
}

function extractPlainUrls(text = "") {
  return [...new Set(
    (String(text || "").match(/https?:\/\/[^\s<>"')\]]+/gi) || [])
      .map((value) => value.trim().replace(/[),.;!?]+$/, ""))
      .filter(Boolean)
  )];
}

function looksLikePersonBody(text = "") {
  const body = String(text || "");
  if (!body) return false;
  return [
    /\b(he was|she was|they were)\b/i,
    /\b(his site|her site|their site)\b/i,
    /\b(cofounded|co-founded|born|died|author of|writer of)\b/i
  ].some((pattern) => pattern.test(body));
}

function looksLikeProperName(title = "") {
  const clean = String(title || "").trim();
  if (!clean || clean.length > 80) return false;
  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return false;
  return tokens.every((token) => /^[A-Z][A-Za-z'’-]+$/.test(token));
}

function inferNodeTypeFromTiddler(tiddler = {}, body = "") {
  const explicit = String(tiddler["xananode-type"] || tiddler.type_hint || "").trim();
  if (explicit) return slugify(explicit, "concept").replace(/-/g, "_");
  const tags = uniqueStrings(tiddler.tags);
  const knownTypes = canonicalNodeTypes();
  for (const tag of tags) {
    const lowered = slugify(tag, "");
    if (knownTypes.has(lowered)) return lowered;
    const alias = canonicalTypeAlias(tag);
    if (alias) return alias;
  }
  const mime = String(tiddler.type || "").toLowerCase();
  const title = String(tiddler.title || "");
  const listValues = Array.isArray(tiddler.list) ? tiddler.list : typeof tiddler.list === "string" ? tiddler.list.split(/\s+/) : [];
  if (listValues.filter(Boolean).length >= 2) return "trail";
  if (String(title).trim().endsWith("?")) return "question";
  if (looksLikeProperName(title) && looksLikePersonBody(body)) return "person";
  if (/\b(question|who is|what is|why does|how do)\b/i.test(body) || body.includes("?")) return "question";
  if (/\b(i think|argues that|shows that|proves|should|must|needs to)\b/i.test(body)) return "claim";
  if (/\b(protocol|means|is defined as|refers to|concept)\b/i.test(body)) return "concept";
  if (/\b(project|workflow|application|tool|repository|repo)\b/i.test(body)) return "project";
  if (/\b(company|organization|organisation|foundation|community|group)\b/i.test(body)) return "organization";
  if (/\b(book|novel|essay|article|radio series|tv series|television series|documentary)\b/i.test(body)) return "publication";
  if (mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/") || mime === "application/pdf" || /^file:/i.test(title)) {
    return "source";
  }
  return "concept";
}

function inferNodeSubtypesFromTiddler(tiddler = {}, nodeType = "concept") {
  const subtypes = [];
  const explicit = uniqueStrings([
    ...(String(tiddler["xananode-subtypes"] || "").split(",").map((value) => value.trim()).filter(Boolean)),
    ...uniqueStrings(tiddler.subtypes)
  ]);
  for (const subtype of explicit) subtypes.push(slugify(subtype, "item").replace(/-/g, "_"));

  const tags = uniqueStrings(tiddler.tags);
  for (const tag of tags) {
    if (String(tag).startsWith("subtype:")) {
      subtypes.push(slugify(String(tag).slice("subtype:".length), "item").replace(/-/g, "_"));
      continue;
    }
    const alias = canonicalSubtypeAlias(tag);
    if (alias && alias !== nodeType) subtypes.push(alias);
  }
  const mime = String(tiddler.type || "").toLowerCase();
  if (nodeType === "source") {
    if (mime.startsWith("image/")) subtypes.push("image");
    if (mime.startsWith("video/")) subtypes.push("video");
    if (mime.startsWith("audio/")) subtypes.push("audio");
    if (mime === "application/pdf") subtypes.push("document");
    if (/wikipedia/i.test(String(tiddler.title || ""))) subtypes.push("website");
  }
  return [...new Set(subtypes)];
}

function inferNodeFacetsFromTiddler(tiddler = {}, nodeType = "concept") {
  const facets = uniqueStrings(tiddler.facets).map((value) => slugify(value, "concept").replace(/-/g, "_"));
  const mime = String(tiddler.type || "").toLowerCase();
  if (nodeType === "source" && (mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/") || mime === "application/pdf")) {
    facets.push("media");
  }
  return [...new Set(facets)];
}

function removeGeneratedMetadataBlock(text = "") {
  const marker = "\n\n---\nProtocol ID:";
  const index = String(text).indexOf(marker);
  return index >= 0 ? String(text).slice(0, index).trim() : String(text).trim();
}

function removeGeneratedViewerSections(text = "") {
  const lines = String(text || "").split(/\r?\n/);
  const blockedHeaders = new Set([
    "! Trail Playlist",
    "! Outgoing Relationships",
    "! Incoming Relationships",
    "! Fragments"
  ]);
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (blockedHeaders.has(lines[index].trim())) break;
    kept.push(lines[index]);
  }
  return kept.join("\n").trim();
}

function normalizeImportedBody(text = "", summary = "") {
  let body = removeGeneratedViewerSections(removeGeneratedMetadataBlock(text));
  const cleanSummary = String(summary || "").trim();
  if (!body) return "";
  if (cleanSummary) {
    const normalizedBody = body.replace(/\r\n/g, "\n");
    const summaryPrefix = `${cleanSummary}\n\n`;
    if (normalizedBody.startsWith(summaryPrefix)) {
      body = normalizedBody.slice(summaryPrefix.length).trim();
    } else if (normalizedBody === cleanSummary) {
      body = "";
    }
  }
  return body.trim();
}

function decodeAssetTiddler(tiddler = {}) {
  const text = tiddler?.text;
  if (typeof text !== "string" || !text.length) return null;
  const mime = String(tiddler.type || "").toLowerCase();
  if (mime === "text/vnd.tiddlywiki" || mime === "text/plain") return Buffer.from(text, "utf8");
  try {
    return Buffer.from(text, "base64");
  } catch {
    return Buffer.from(text, "utf8");
  }
}

function extensionForMimeType(mimeType = "", fallback = "bin") {
  const mime = String(mimeType || "").toLowerCase();
  if (mime === "image/svg+xml") return "svg";
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/gif") return "gif";
  if (mime === "image/webp") return "webp";
  if (mime === "video/mp4") return "mp4";
  if (mime === "video/webm") return "webm";
  if (mime === "audio/mpeg") return "mp3";
  if (mime === "audio/wav") return "wav";
  if (mime === "application/pdf") return "pdf";
  if (mime === "application/json") return "json";
  if (mime === "text/plain") return "txt";
  return fallback;
}

function normalizeTiddlerTags(tags = []) {
  return uniqueStrings(tags).filter((tag) => !["xananode", "protocol node", "asset"].includes(String(tag).trim().toLowerCase()));
}

function normalizeTiddlyTimestamp(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const match = raw.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})$/);
  if (!match) return raw;
  const [, year, month, day, hour, minute, second, millis] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${millis}Z`;
}

function buildImportedManifest(tiddlers = [], options = {}) {
  const manifest = readManifestFromTiddlers(tiddlers) || {};
  const name = options.name || manifest.name || "Imported TiddlyWiki Substrate";
  const namespace = options.namespace || manifest.namespace || slugify(name, "tiddlywiki");
  return {
    id: options.id || manifest.id || namespace,
    name,
    version: options.version || manifest.version || "0.1.0",
    namespace,
    schema_version: manifest.schema_version || "xananode-core@0.5.0",
    repositoryUrl: options.repositoryUrl || manifest.repository?.url || "local",
    defaultBranch: options.defaultBranch || manifest.repository?.default_branch || "main",
    maintainers: manifest.maintainers || []
  };
}

function ensureImportableWorkspaceRoot(outputDir, manifest) {
  const resolved = path.resolve(outputDir);
  const existing = fs.existsSync(resolved) ? fs.readdirSync(resolved) : [];
  if (!fs.existsSync(resolved) || existing.length === 0) {
    initSubstrate(resolved, {
      name: manifest.name,
      namespace: manifest.namespace,
      repositoryUrl: manifest.repositoryUrl,
      defaultBranch: manifest.defaultBranch
    });
  } else if (!fs.existsSync(path.join(resolved, "substrate.json"))) {
    throw new Error(`TiddlyWiki import target is not an empty directory or substrate root: ${resolved}`);
  }

  const substrateJsonPath = path.join(resolved, "substrate.json");
  const currentManifest = fs.existsSync(substrateJsonPath)
    ? JSON.parse(fs.readFileSync(substrateJsonPath, "utf8"))
    : {};
  writeJson(substrateJsonPath, {
    ...currentManifest,
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    namespace: manifest.namespace,
    schema_version: manifest.schema_version,
    repository: {
      type: "git",
      url: manifest.repositoryUrl,
      default_branch: manifest.defaultBranch
    },
    maintainers: manifest.maintainers
  });
  return resolved;
}

function parseRelationshipTiddler(tiddler = {}) {
  if (String(tiddler["xananode-record-kind"] || "") !== "relationship") return null;
  try {
    const parsed = JSON.parse(String(tiddler.text || "{}"));
    if (!parsed?.source || !parsed?.target || !parsed?.type) return null;
    return parsed;
  } catch {
    return null;
  }
}

function buildNodeRecordFromTiddler(tiddler = {}, namespace, titleToLocalId = new Map()) {
  const summary = String(tiddler["xananode-summary"] || tiddler.caption || "").trim();
  const body = normalizeImportedBody(String(tiddler.text || ""), summary);
  const nodeType = inferNodeTypeFromTiddler(tiddler, body);
  const localId = slugify(
    String(tiddler["xananode-id"] || "").split("/").at(-1)
      || String(tiddler.title || "")
      || "node",
    "node"
  );
  const protocolId = String(tiddler["xananode-id"] || "").trim()
    || protocolIdFor(localId, { type: nodeType }, namespace);
  titleToLocalId.set(String(tiddler.title || protocolId), protocolId);
  const subtypes = inferNodeSubtypesFromTiddler(tiddler, nodeType);
  const facets = inferNodeFacetsFromTiddler(tiddler, nodeType);
  const tags = normalizeTiddlerTags(tiddler.tags);
  const urls = extractPlainUrls(body);
  const data = {
    id: localId,
    protocol_id: protocolId,
    title: String(tiddler.title || protocolId),
    type: nodeType,
    summary,
    created_by: String(tiddler.creator || tiddler["modifier"] || "unknown"),
    ...(subtypes.length ? { subtypes } : {}),
    ...(facets.length ? { facets } : {}),
    ...(tags.length ? { tags } : {}),
    ...(urls.length ? { external_urls: urls } : {}),
    ...(String(tiddler.type || "").trim() ? { tiddlywiki_type: String(tiddler.type) } : {}),
    ...(tiddler.created ? { created_at: normalizeTiddlyTimestamp(tiddler.created) } : {}),
    ...(tiddler.modified ? { updated_at: normalizeTiddlyTimestamp(tiddler.modified) } : {})
  };
  return {
    protocolId,
    data,
    body,
    tiddler,
    localId
  };
}

function attachAssetInfo(nodeRecord, assetTiddlersByTitle = new Map(), assetsDir) {
  const assetTitle = String(nodeRecord?.tiddler?.["xananode-asset-tiddler"] || "").trim();
  const directMime = String(nodeRecord?.tiddler?.type || "").toLowerCase();
  if (assetTitle && assetTiddlersByTitle.has(assetTitle)) {
    const assetTiddler = assetTiddlersByTitle.get(assetTitle);
    const assetPathHint = String(nodeRecord?.tiddler?.["xananode-asset-path"] || assetTiddler?.["xananode-asset-path"] || "");
    const ext = path.extname(assetPathHint).replace(/^\./, "") || extensionForMimeType(assetTiddler.type, "bin");
    const fileName = `${slugify(nodeRecord.localId || nodeRecord.data.title, "asset")}.${ext}`;
    const relativePath = path.join("assets", "media", fileName).replace(/\\/g, "/");
    const buffer = decodeAssetTiddler(assetTiddler);
    if (buffer) {
      fs.writeFileSync(path.join(assetsDir, fileName), buffer);
      nodeRecord.data.asset_path = relativePath;
      nodeRecord.data.asset_role = "primary_media";
      nodeRecord.data.mime_type = assetTiddler.type || nodeRecord.data.mime_type || "";
      nodeRecord.data.rights_status = nodeRecord.data.rights_status || "unknown";
    }
    return;
  }

  if (directMime && directMime !== "text/vnd.tiddlywiki" && directMime !== "application/json" && typeof nodeRecord?.tiddler?.text === "string" && nodeRecord.tiddler.text.trim()) {
    const ext = extensionForMimeType(directMime, "bin");
    const fileName = `${slugify(nodeRecord.localId || nodeRecord.data.title, "asset")}.${ext}`;
    const relativePath = path.join("assets", "media", fileName).replace(/\\/g, "/");
    const buffer = decodeAssetTiddler(nodeRecord.tiddler);
    if (buffer) {
      fs.writeFileSync(path.join(assetsDir, fileName), buffer);
      nodeRecord.data.asset_path = relativePath;
      nodeRecord.data.asset_role = "primary_media";
      nodeRecord.data.mime_type = directMime;
      nodeRecord.data.rights_status = nodeRecord.data.rights_status || "unknown";
      nodeRecord.data.facets = [...new Set([...(nodeRecord.data.facets || []), "media"])];
      if (nodeRecord.data.type !== "source") nodeRecord.data.type = "source";
    }
  }
}

function buildGenericLinkRelationships(nodeRecords = [], titleToProtocolId = new Map(), namespace = "local") {
  const relationships = [];
  const seen = new Set();
  const linkPattern = /\[\[([^\]]+)\]\]/g;
  for (const nodeRecord of nodeRecords) {
    const text = String(nodeRecord.body || "");
    let match = null;
    let index = 0;
    while ((match = linkPattern.exec(text))) {
      const rawTarget = String(match[1] || "").split("|").pop().trim();
      const targetId = titleToProtocolId.get(rawTarget);
      if (!targetId || targetId === nodeRecord.protocolId) continue;
      const key = `${nodeRecord.protocolId}::mentions::${targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      relationships.push({
        id: relationshipIdFor(namespace, nodeRecord.protocolId, "mentions", targetId, index),
        source: nodeRecord.protocolId,
        target: targetId,
        type: "mentions"
      });
      index += 1;
    }
  }
  return relationships;
}

function buildTextInferredRelationships(nodeRecords = [], namespace = "local") {
  const relationships = [];
  const seen = new Set();
  const targetNodes = nodeRecords.map((nodeRecord) => ({
    id: nodeRecord.protocolId,
    protocolId: nodeRecord.protocolId,
    title: nodeRecord.data.title,
    type: nodeRecord.data.type,
    body: nodeRecord.body,
    data: nodeRecord.data
  }));
  for (const nodeRecord of nodeRecords) {
    const analysis = analyzeTextIntake(nodeRecord.body || "", {
      title: nodeRecord.data.title,
      type: nodeRecord.data.type,
      nodes: targetNodes.filter((target) => target.protocolId !== nodeRecord.protocolId)
    });
    let index = 0;
    for (const suggestion of analysis.mention_relationships || []) {
      const targetId = String(suggestion.target || "").trim();
      if (!targetId || targetId === nodeRecord.protocolId) continue;
      const key = `${nodeRecord.protocolId}::${suggestion.type || "mentions"}::${targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      relationships.push({
        id: relationshipIdFor(namespace, nodeRecord.protocolId, suggestion.type || "mentions", targetId, index),
        source: nodeRecord.protocolId,
        target: targetId,
        type: suggestion.type || "mentions",
        ...(suggestion.summary ? { summary: suggestion.summary } : {})
      });
      index += 1;
    }
  }
  return relationships;
}

export async function importTiddlyWikiArtifacts(source, outDir, options = {}) {
  const sourcePath = path.resolve(source || ".");
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`TiddlyWiki import source does not exist: ${sourcePath}`);
  }
  if (fs.statSync(sourcePath).isDirectory()) {
    throw new Error(`TiddlyWiki import expects a JSON export file, not a directory: ${sourcePath}`);
  }

  const tiddlers = readTiddlyWikiExport(sourcePath);
  if (!Array.isArray(tiddlers) || !tiddlers.length) {
    throw new Error(`TiddlyWiki export contains no tiddlers: ${sourcePath}`);
  }
  const manifest = buildImportedManifest(tiddlers, options);
  const rootDir = ensureImportableWorkspaceRoot(outDir, manifest);
  const contentDir = path.join(rootDir, "content", "nodes", "tiddlywiki-import");
  const assetsDir = path.join(rootDir, "assets", "media");
  const bootstrapTrailPath = path.join(rootDir, "content", "nodes", "start-here.md");
  if (fs.existsSync(bootstrapTrailPath)) fs.rmSync(bootstrapTrailPath, { force: true });
  fs.rmSync(contentDir, { recursive: true, force: true });
  fs.mkdirSync(contentDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  const assetTiddlersByTitle = new Map();
  const explicitRelationships = [];
  for (const tiddler of tiddlers) {
    if (String(tiddler?.["xananode-record-kind"] || "") === "asset") {
      assetTiddlersByTitle.set(String(tiddler.title || ""), tiddler);
      continue;
    }
    const relationship = parseRelationshipTiddler(tiddler);
    if (relationship) explicitRelationships.push(relationship);
  }

  const nodeTiddlers = tiddlers.filter((tiddler) => {
    const kind = String(tiddler?.["xananode-record-kind"] || "");
    if (kind === "asset" || kind === "relationship") return false;
    const title = String(tiddler?.title || "");
    if (!title || title.startsWith("$:/")) return false;
    return true;
  });
  if (!nodeTiddlers.length && !assetTiddlersByTitle.size && !explicitRelationships.length) {
    throw new Error(`TiddlyWiki export did not contain any importable tiddlers: ${sourcePath}`);
  }

  const titleToProtocolId = new Map();
  const nodeRecords = nodeTiddlers.map((tiddler) => buildNodeRecordFromTiddler(tiddler, manifest.namespace, titleToProtocolId));
  for (const nodeRecord of nodeRecords) {
    attachAssetInfo(nodeRecord, assetTiddlersByTitle, assetsDir);
    if (nodeRecord.data.type === "trail" && Array.isArray(nodeRecord.tiddler.list)) {
      nodeRecord.data.nodes = nodeRecord.tiddler.list
        .map((title) => titleToProtocolId.get(String(title)))
        .filter(Boolean);
    }
  }

  const relationshipsBySource = new Map();
  const allRelationships = [...explicitRelationships];
  for (const nodeRecord of nodeRecords) {
    if (nodeRecord.data.type === "trail" && Array.isArray(nodeRecord.data.nodes) && nodeRecord.data.nodes.length) {
      const playlist = nodeRecord.data.nodes;
      allRelationships.push({
        id: relationshipIdFor(manifest.namespace, nodeRecord.protocolId, "starts_with", playlist[0], 0),
        source: nodeRecord.protocolId,
        target: playlist[0],
        type: "starts_with"
      });
      for (let index = 0; index < playlist.length - 1; index += 1) {
        allRelationships.push({
          id: relationshipIdFor(manifest.namespace, playlist[index], "continues_to", playlist[index + 1], index),
          source: playlist[index],
          target: playlist[index + 1],
          type: "continues_to"
        });
      }
    }
  }
  allRelationships.push(...buildGenericLinkRelationships(nodeRecords, titleToProtocolId, manifest.namespace));
  allRelationships.push(...buildTextInferredRelationships(nodeRecords, manifest.namespace));

  const dedupedRelationships = [];
  const seenRelationshipKeys = new Set();
  for (const relationship of allRelationships) {
    if (!relationship?.source || !relationship?.target || !relationship?.type) continue;
    const id = relationship.id || relationshipIdFor(manifest.namespace, relationship.source, relationship.type, relationship.target, dedupedRelationships.length);
    const key = `${relationship.source}::${relationship.type}::${relationship.target}`;
    if (seenRelationshipKeys.has(key)) continue;
    seenRelationshipKeys.add(key);
    const normalized = {
      id,
      source: relationship.source,
      target: relationship.target,
      type: relationship.type,
      ...(relationship.summary ? { summary: relationship.summary } : {})
    };
    dedupedRelationships.push(normalized);
    if (!relationshipsBySource.has(normalized.source)) relationshipsBySource.set(normalized.source, []);
    relationshipsBySource.get(normalized.source).push({
      type: normalized.type,
      target: normalized.target,
      ...(normalized.summary ? { summary: normalized.summary } : {})
    });
  }

  for (const nodeRecord of nodeRecords) {
    const slug = slugify(nodeRecord.data.title || nodeRecord.localId, "node");
    const relativeFile = path.join("content", "nodes", "tiddlywiki-import", `${slug}.md`).replace(/\\/g, "/");
    delete nodeRecord.data.id;
    nodeRecord.data.protocol_id = nodeRecord.protocolId;
    if (relationshipsBySource.has(nodeRecord.protocolId)) {
      nodeRecord.data.relationships = relationshipsBySource.get(nodeRecord.protocolId);
    }
    writeMarkdownNode(path.join(rootDir, relativeFile), nodeRecord.data, nodeRecord.body || "");
  }

  const relationshipsJsonPath = path.join(rootDir, "relationships.json");
  if (fs.existsSync(relationshipsJsonPath)) fs.rmSync(relationshipsJsonPath, { force: true });
  const report = {
    generated_at: new Date().toISOString(),
    source: sourcePath,
    manifest: {
      id: manifest.id,
      name: manifest.name,
      namespace: manifest.namespace,
      version: manifest.version
    },
    counts: {
      tiddlers: tiddlers.length,
      nodes: nodeRecords.length,
      relationships: dedupedRelationships.length,
      asset_tiddlers: assetTiddlersByTitle.size
    }
  };
  const reportFile = path.join(rootDir, "reports", "tiddlywiki-import-report.json");
  writeJson(reportFile, report);
  return {
    rootDir,
    reportFile,
    manifest: report.manifest,
    counts: report.counts
  };
}
