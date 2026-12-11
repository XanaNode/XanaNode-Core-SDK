import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildSubstrate, filterSubstrateForSharing } from "./build.js";
import { writeJson } from "./io.js";
import { loadSubstratePack } from "./packs.js";
import { validateSubstrateArtifacts } from "./validate.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundledCanonicalPackRoot = path.join(packageRoot, "packs", "xananode-canonical");
const schemaRoot = path.join(packageRoot, "schemas");
const registryRoot = path.join(packageRoot, "registry");
const protocolRoot = path.join(packageRoot, "vendor", "xananode-protocol");
const protocolSchemaRoot = path.join(protocolRoot, "schemas");
const assertedAt = "2026-06-19T00:00:00.000Z";
const staleSyntheticRelationshipIds = new Set([
  "xananode.canonical:rel/claim-fragments-can-address-ranges-timecodes-and-media-regions-responds_to-claim-copy-paste-breaks-lineage",
  "xananode.canonical:rel/project-xananode-hugo-theme-uses-source-protocol-artifact-examples-minimal-substrate-artifact-3",
  "xananode.canonical:rel/project-xananode-protocol-uses-source-protocol-artifact-examples-minimal-substrate-artifact-4",
  "xananode.canonical:rel/project-xananode-protocol-uses-source-protocol-artifact-governance-artifact-3",
  "xananode.canonical:rel/project-xananode-protocol-uses-source-protocol-artifact-registry-artifact-1",
  "xananode.canonical:rel/project-xananode-protocol-uses-source-protocol-artifact-schemas-artifact-0",
  "xananode.canonical:rel/project-xananode-protocol-uses-source-protocol-artifact-specs-artifact-2"
]);

// Canonical node text lives in `body` (schema:text). Fold any legacy `content`
// alias into `body` so the generated pack only ever emits one field.
function foldNodeContentIntoBody(node) {
  if (!node || typeof node !== "object" || !("content" in node)) return node;
  const { content, ...rest } = node;
  if (rest.body === undefined || rest.body === null || rest.body === "") {
    rest.body = content;
  }
  return rest;
}

function isSuppressedExampleRecord(record) {
  const values = [
    record?.id,
    record?.source,
    record?.target,
    record?.artifact_path,
    record?.source_url,
    record?.summary
  ].map((value) => String(value || ""));
  return values.some((value) =>
    value.startsWith("example.museum:")
    || value.includes("example.museum")
    || value.includes("custom-extension-substrate")
    || value.includes("Museum Extension Example Namespace")
    || value.includes("node-types.example.museum.json")
    || value.includes("relationship-types.example.museum.json")
  );
}

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function safeNodeFileName(node) {
  const id = String(node.id || node.protocol_id || node.title || "node");
  return `${id.replace(/[^A-Za-z0-9_.-]+/g, "_")}.json`;
}

function cleanBundledRecord(record) {
  const { imported_from, pack_id, pack_mode, ...clean } = record;
  return clean;
}

function isGeneratedCanonicalSyntheticRecord(record) {
  const id = String(record?.id || "");
  const source = String(record?.source || "");
  const target = String(record?.target || "");
  return source.startsWith("xananode.canonical:question/")
    || id.startsWith("xananode.canonical:question/")
    || id.startsWith("xananode.canonical:rel/question-")
    || id === "xananode.canonical:concept/self-federating-stack"
    || id === "xananode.canonical:concept/addressable-fragment-selectors"
    || id === "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates"
    || id === "xananode.canonical:claim/canonical-assembles-federated-stack-layer-substrates"
    || id === "xananode.canonical:claim/fragments-can-address-ranges-timecodes-and-media-regions"
    || id === "xananode.canonical:concept/non-destructive-merge-review"
    || id === "xananode.canonical:claim/possible-match-preserves-local-identity-until-review"
    || id === "xananode.canonical:trail/federation-merge-proof"
    || id === "xananode.canonical:trail/federated-stack-proof"
    || source === "xananode.canonical:concept/self-federating-stack"
    || source === "xananode.canonical:concept/addressable-fragment-selectors"
    || source === "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates"
    || source === "xananode.canonical:claim/canonical-assembles-federated-stack-layer-substrates"
    || source === "xananode.canonical:claim/fragments-can-address-ranges-timecodes-and-media-regions"
    || source === "xananode.canonical:concept/non-destructive-merge-review"
    || source === "xananode.canonical:claim/possible-match-preserves-local-identity-until-review"
    || source === "xananode.canonical:trail/federation-merge-proof"
    || source === "xananode.canonical:trail/federated-stack-proof"
    || id.includes("-publishes-source-federated-substrate-")
    || id === "xananode.canonical:rel/claim-fragments-can-address-ranges-timecodes-and-media-regions-responds_to-claim-copy-paste-breaks-lineage";
}

function duplicatePreference(node) {
  const id = String(node?.id || "");
  const subtype = String(node?.subtype || "");
  const type = String(node?.type || "");
  if (subtype === "canonical_schema_record") return 80;
  if (id.includes("protocol-artifact-") && type === "media") return 78;
  if (id.includes("protocol-artifact-") && type === "source") return 76;
  if (id.includes(":source/repository-")) return 75;
  if (subtype === "git_repository") return 70;
  if (subtype === "validation_rule") return 45;
  return 50;
}

function duplicateIdentityKey(node) {
  const title = String(node?.title || "").trim().toLowerCase();
  const type = String(node?.type || "").trim().toLowerCase();
  const artifactPath = String(node?.artifact_path || "").trim().toLowerCase();
  if (!title || !type) return "";
  if (artifactPath && String(node?.id || "").includes("protocol-artifact-")) {
    return `protocol-artifact::${artifactPath}`;
  }
  if (type === "schema" && String(node?.source_url || "").includes("github.com/kingc95/XanaNode-Protocol/blob/main/")) {
    return `${type}::${title}`;
  }
  if (type === "source" && String(node?.subtype || "") === "git_repository") {
    return `${type}::${title}`;
  }
  return "";
}

function collapseDuplicateCanonicalNodes(nodes = [], relationships = []) {
  const canonicalByKey = new Map();
  const aliasById = new Map();
  const duplicates = [];

  for (const node of nodes) {
    const key = duplicateIdentityKey(node);
    if (!key) continue;
    const existing = canonicalByKey.get(key);
    if (!existing) {
      canonicalByKey.set(key, node);
      continue;
    }
    const preferred = duplicatePreference(node) > duplicatePreference(existing) ? node : existing;
    const duplicate = preferred === node ? existing : node;
    canonicalByKey.set(key, preferred);
    aliasById.set(duplicate.id, preferred.id);
    duplicates.push({
      dropped: duplicate.id,
      kept: preferred.id,
      title: preferred.title,
      type: preferred.type
    });
  }

  if (!duplicates.length) return { nodes, relationships, duplicates };

  const droppedIds = new Set(duplicates.map((item) => item.dropped));
  const rewrittenRelationships = relationships
    .filter((relationship) => !droppedIds.has(relationship.id))
    .map((relationship) => ({
      ...relationship,
      source: aliasById.get(relationship.source) || relationship.source,
      target: aliasById.get(relationship.target) || relationship.target
    }))
    .filter((relationship) => relationship.source !== relationship.target);
  const relationshipMap = new Map();
  for (const relationship of rewrittenRelationships) {
    const key = [relationship.source, relationship.type, relationship.target].join("::");
    if (!relationshipMap.has(key)) relationshipMap.set(key, relationship);
  }

  return {
    nodes: nodes.filter((node) => !droppedIds.has(node.id)),
    relationships: [...relationshipMap.values()],
    duplicates
  };
}

function protocolRawRelativePath(node) {
  const candidates = [
    node?.schema_path,
    node?.artifact_path,
    node?.example_path,
    node?.source_url
  ].filter(Boolean);
  for (const value of candidates) {
    const raw = String(value || "");
    if (raw.includes("github.com/XanaNode/XanaNode/blob/main/")) {
      return raw.split("github.com/XanaNode/XanaNode/blob/main/").pop();
    }
    if (raw.includes("github.com/kingc95/XanaNode-Protocol/blob/main/")) {
      return raw.split("github.com/kingc95/XanaNode-Protocol/blob/main/").pop();
    }
    if (raw.includes("github.com/kingc95/XanaNode/blob/main/")) {
      return raw.split("github.com/kingc95/XanaNode/blob/main/").pop();
    }
    if (!/^https?:\/\//.test(raw)) {
      return raw.replace(/\\/g, "/").replace(/^\.\.\//, "");
    }
  }
  return "";
}

function attachProtocolRawSnapshots(nodes = [], outDir, generatedAt = new Date().toISOString()) {
  const copied = [];
  const updatedNodes = nodes.map((node) => {
    const relativePath = protocolRawRelativePath(node);
    if (!relativePath || relativePath.endsWith("/")) return node;
    const sourcePath = path.resolve(protocolRoot, relativePath);
    if (!sourcePath.startsWith(protocolRoot) || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) return node;

    const assetPath = `assets/raw/protocol/${safeRelativeAssetPath(relativePath)}`;
    const targetPath = path.join(outDir, assetPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
    const contentId = sha256File(sourcePath);
    copied.push({ node: node.id, source: relativePath, asset_path: assetPath, content_id: contentId });
    return {
      ...node,
      asset_path: node.asset_path || assetPath,
      asset_role: node.asset_role || "canonical_raw_source",
      content_id: node.content_id || contentId,
      source_snapshot: {
        ...(node.source_snapshot || {}),
        captured_at: generatedAt,
        source_url: node.source_url || protocolSourceUrl(relativePath),
        method: "archive",
        content_id: contentId,
        rights_status: node.rights_status || "canonical-public",
        tool: "@xananode/core"
      }
    };
  });
  return { nodes: updatedNodes, copied };
}

function listProtocolRawFiles(root = protocolRoot) {
  const includeRoots = new Set(["conformance", "contexts", "examples", "governance", "links", "media", "proposals", "registry", "schemas", "specs", "tools"]);
  const includeRootFiles = new Set(["LICENSE.md", "NOTICE", "README.md", "TRADEMARK.md"]);
  const includeExtensions = new Set([".json", ".jsonld", ".md", ".txt", ".svg", ".png", ".ico", ".webmanifest"]);
  const files = [];

  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const fullPath = path.join(dir, entry.name);
      const relativePath = path.relative(root, fullPath).replace(/\\/g, "/");
      const top = relativePath.split("/")[0];
      if (entry.isDirectory()) {
        if (includeRoots.has(top)) visit(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name);
      if (!includeRootFiles.has(relativePath) && !includeRoots.has(top)) continue;
      if (!includeExtensions.has(ext) && !includeRootFiles.has(relativePath)) continue;
      files.push(relativePath);
    }
  }

  visit(root);
  return files.sort((a, b) => a.localeCompare(b));
}

function copyProtocolRawRepositorySnapshot(outDir) {
  const copied = [];
  for (const relativePath of listProtocolRawFiles()) {
    const sourcePath = path.resolve(protocolRoot, relativePath);
    if (!sourcePath.startsWith(protocolRoot) || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) continue;
    const assetPath = `assets/raw/protocol/${safeRelativeAssetPath(relativePath)}`;
    const targetPath = path.join(outDir, assetPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
    copied.push({
      source: relativePath,
      asset_path: assetPath,
      content_id: sha256File(sourcePath)
    });
  }
  return copied;
}

function copyProtocolProjectionAssets(outDir) {
  const source = path.join(protocolRoot, "media", "projection");
  if (!fs.existsSync(source)) return [];
  const target = path.join(outDir, "assets", "projection");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
  const copied = [];
  const stack = [source];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const relative = path.relative(source, full).replaceAll("\\", "/");
      copied.push({
        source: `media/projection/${relative}`,
        asset_path: `assets/projection/${relative}`,
        content_id: sha256File(full)
      });
    }
  }
  return copied;
}

function collectSourceAssetFiles(rootDir) {
  const assetRoot = path.join(rootDir, "assets");
  if (!fs.existsSync(assetRoot)) return [];
  const files = [];
  const stack = [assetRoot];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(path.relative(rootDir, fullPath).replace(/\\/g, "/"));
    }
  }
  return files;
}

function localAssetPathCandidates(node) {
  const candidates = [
    node?.asset_path,
    node?.file,
    node?.source_snapshot?.asset_path,
    node?.source_snapshot?.file
  ].filter(Boolean);
  return candidates
    .map((value) => String(value || "").replace(/\\/g, "/"))
    .filter((value) => value && !/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith("//"));
}

function copySourcePackAssets(sourceRoots = [], outDir, nodes = []) {
  const copiedByAssetPath = new Map();
  const duplicates = [];
  const conflicts = [];
  const roots = asArray(sourceRoots).map((root) => path.resolve(root));
  const assetPaths = new Set();

  for (const root of roots) {
    for (const relativePath of collectSourceAssetFiles(root)) assetPaths.add(relativePath);
  }
  for (const node of nodes) {
    for (const assetPath of localAssetPathCandidates(node)) assetPaths.add(assetPath);
  }

  for (const assetPath of [...assetPaths].sort((a, b) => a.localeCompare(b))) {
    const safePath = safeRelativeAssetPath(assetPath);
    if (!safePath) continue;
    const source = roots
      .map((root) => path.resolve(root, assetPath))
      .find((candidate) => roots.some((root) => candidate.startsWith(`${root}${path.sep}`) || candidate === root) && fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!source) continue;
    const contentId = sha256File(source);
    const targetAssetPath = safePath.startsWith("assets/") ? safePath : `assets/imported/${safePath}`;
    const existing = copiedByAssetPath.get(targetAssetPath);
    if (existing) {
      if (existing.content_id === contentId) {
        duplicates.push({ asset_path: targetAssetPath, source: path.relative(process.cwd(), source).replace(/\\/g, "/"), duplicate_of: existing.source, content_id: contentId });
        continue;
      }
      conflicts.push({ asset_path: targetAssetPath, source: path.relative(process.cwd(), source).replace(/\\/g, "/"), existing_source: existing.source, existing_content_id: existing.content_id, content_id: contentId });
      continue;
    }
    const targetPath = path.join(outDir, targetAssetPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(source, targetPath);
    const record = {
      source: path.relative(process.cwd(), source).replace(/\\/g, "/"),
      asset_path: targetAssetPath,
      content_id: contentId
    };
    copiedByAssetPath.set(targetAssetPath, record);
  }

  return {
    copied: [...copiedByAssetPath.values()],
    duplicates,
    conflicts
  };
}

function mergeNodeRecord(existing, incoming) {
  if (!existing) return incoming;
  return {
    ...existing,
    ...incoming,
    relationships: Object.prototype.hasOwnProperty.call(incoming, "relationships")
      ? incoming.relationships || []
      : existing.relationships || []
  };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function sha256File(filePath) {
  return `sha256:${crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex")}`;
}

function safeRelativeAssetPath(relativePath) {
  return String(relativePath || "")
    .replace(/\\/g, "/")
    .replace(/^\.\.\//, "")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((part) => part.replace(/[^A-Za-z0-9._-]+/g, "-"))
    .join("/");
}

function packageVersion() {
  try {
    return readJson(path.join(packageRoot, "package.json")).version || "";
  } catch {
    return "";
  }
}

function gitValue(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", shell: false });
  return result.status === 0 ? result.stdout.trim() : "";
}

function buildTimestamp(options = {}) {
  return options.generatedAt || process.env.XANANODE_BUILD_DATE || new Date().toISOString();
}

function coreBuildMetadata(options = {}) {
  const generatedAt = buildTimestamp(options);
  return {
    version: packageVersion(),
    git_commit: gitValue(packageRoot, ["rev-parse", "HEAD"]),
    git_branch: gitValue(packageRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
    repository: "XanaNode/XanaNode-Core-SDK",
    generated_at: generatedAt,
    built_by: "@xananode/core",
    runtime: `node ${process.version}`,
    platform: `${process.platform}/${process.arch}`,
    dependencies: [
      {
        name: "XanaNode Protocol",
        version: "",
        repository: "XanaNode/XanaNode",
        relationship: "uses",
        ...(gitValue(protocolRoot, ["rev-parse", "HEAD"]) ? { version: gitValue(protocolRoot, ["rev-parse", "--short", "HEAD"]) } : {})
      }
    ],
    ...(options.buildMetadata || {})
  };
}

function registrySlug(value) {
  return String(value || "type")
    .replace(/^[^:]+:/, "")
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function latestRegistryFile(prefix) {
  const registrySchemaRoot = protocolSchemaRoot;
  const files = fs.readdirSync(registrySchemaRoot)
    .filter((name) => name.startsWith(`${prefix}.v`) && name.endsWith(".json") && !name.includes(".schema."))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return files.at(-1);
}

function registryNodeId(kind, type) {
  return `xananode.canonical:schema/${kind}-${registrySlug(type)}`;
}

function subtypeNodeId(nodeType, subtype) {
  return registryNodeId("node-subtype", `${nodeType}-${subtype}`);
}

function projectionMediaNodeId(kind, value) {
  return `xananode.canonical:media/${kind}-${registrySlug(value)}-projection-icon`;
}

function registryRelationshipId(kind, type) {
  return `xananode.canonical:rel/registry-contains-${kind}-${registrySlug(type)}`;
}

function protocolSourceUrl(relativePath) {
  return `https://github.com/XanaNode/XanaNode/blob/main/${String(relativePath || "").replace(/\\/g, "/").replace(/^\.\.\//, "")}`;
}

function protocolRawFileKind(relativePath) {
  const ext = path.extname(relativePath).toLowerCase();
  if ([".svg", ".png", ".ico"].includes(ext)) {
    return {
      type: "media",
      subtype: "protocol_media_asset",
      media_type: "image",
      mime_type: ext === ".svg" ? "image/svg+xml" : ext === ".ico" ? "image/x-icon" : "image/png"
    };
  }
  if ([".json", ".jsonld", ".webmanifest"].includes(ext)) {
    return {
      type: "schema",
      subtype: "protocol_json_artifact",
      media_type: "document",
      mime_type: ext === ".jsonld" ? "application/ld+json" : "application/json"
    };
  }
  return {
    type: "source",
    subtype: "protocol_document",
    media_type: "document",
    mime_type: "text/markdown"
  };
}

function protocolArtifactReferenceId(relativePath) {
  const clean = String(relativePath || "").replace(/\\/g, "/").replace(/^\.\.\//, "").replace(/\/+$/, "");
  if (!clean) return "";
  const ext = path.extname(clean).toLowerCase();
  if (!ext) {
    return `xananode.canonical:schema/protocol-artifact-${registrySlug(clean)}`;
  }
  const kind = protocolRawFileKind(clean);
  return `xananode.canonical:${kind.type}/protocol-artifact-${registrySlug(clean)}`;
}

function shouldElevateProtocolRawFileToNode(relativePath) {
  const clean = String(relativePath || "").replace(/\\/g, "/");
  if (["README.md", "LICENSE.md", "NOTICE", "TRADEMARK.md"].includes(clean)) return true;
  if (
    clean.startsWith("contexts/") ||
    clean.startsWith("examples/") ||
    clean.startsWith("governance/") ||
    clean.startsWith("proposals/") ||
    clean.startsWith("registry/") ||
    clean.startsWith("schemas/") ||
    clean.startsWith("specs/")
  ) {
    return true;
  }
  if (clean === "media/images/xananode-icon.svg") return true;
  return false;
}

function protocolRawFileTitle(relativePath) {
  const clean = String(relativePath || "").replace(/\\/g, "/");
  if (clean === "README.md") return "XanaNode Protocol README";
  if (clean === "LICENSE.md") return "XanaNode Protocol License";
  if (clean === "TRADEMARK.md") return "XanaNode Trademark Policy";
  if (clean === "NOTICE") return "XanaNode Protocol Notice";
  return clean
    .split("/")
    .filter(Boolean)
    .map((part) => {
      let label = part;
      const versionMatch = label.match(/\.v(\d+\.\d+\.\d+)(?=\.|$)/i);
      const versionLabel = versionMatch ? ` v${versionMatch[1]}` : "";
      label = label.replace(/\.schema\.json$/i, " Schema");
      label = label.replace(/\.context\.jsonld$/i, " Context");
      label = label.replace(/\.v\d+\.\d+\.\d+(?=\.|$)/i, "");
      label = label.replace(/\.jsonld$/i, "");
      label = label.replace(/\.json$/i, "");
      label = label.replace(/\.md$/i, "");
      label = label.replace(/[._-]+/g, " ");
      label = label.replace(/\bXananode\b/g, "XanaNode");
      label = label.replace(/\bJsonld\b/g, "JSON-LD");
      label = label.replace(/\bReadme\b/g, "README");
      label = label.replace(/\bRo Crate\b/g, "RO-Crate");
      label = label.replace(/\bXml\b/g, "XML");
      label = label.replace(/\bJson\b/g, "JSON");
      label = label.replace(/\bLd\b/g, "LD");
      label = label.replace(/\s+/g, " ").trim();
      label = label.replace(/\b\w/g, (letter) => letter.toUpperCase());
      label = label.replace(/\bReadme\b/g, "README");
      label = label.replace(/\bJson\b/g, "JSON");
      label = label.replace(/\bLd\b/g, "LD");
      label = label.replace(/\bXml\b/g, "XML");
      label = label.replace(/\bRo Crate\b/g, "RO-Crate");
      label = label.replace(/\bXananode\b/g, "XanaNode");
      return `${label}${versionLabel}`.trim();
    })
    .join(" / ");
}

function canonicalSchemaTitle(schemaId) {
  let label = String(schemaId || "")
    .replace(/[._-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
  label = label.replace(/\bXananode\b/g, "XanaNode");
  label = label.replace(/\bJsonld\b/g, "JSON-LD");
  label = label.replace(/\bJson\b/g, "JSON");
  label = label.replace(/\bLd\b/g, "LD");
  return `${label} Schema`;
}

function protocolRawFileSummary(relativePath) {
  const clean = String(relativePath || "").replace(/\\/g, "/");
  const title = protocolRawFileTitle(clean);
  const ext = path.extname(clean).toLowerCase();
  const basename = clean.split("/").at(-1) || clean;
  const titleLeaf = title.split(" / ").at(-1) || title;

  if (clean === "README.md") return "The main human-readable overview of the XanaNode protocol.";
  if (clean === "LICENSE.md") return "The license document describing how XanaNode protocol materials may be used and shared.";
  if (clean === "TRADEMARK.md") return "The trademark policy describing how the XanaNode name and logo may be referenced.";
  if (clean === "NOTICE") return "The notice file summarizing protocol copyright, licensing, and trademark attribution.";
  if (clean === "contexts/xananode.context.jsonld") return "The JSON-LD context that maps XanaNode terms into linked-data form.";
  if (clean === "media/images/xananode-icon.svg") return "The canonical XanaNode icon asset used across official projections and tools.";

  if (clean.startsWith("examples/")) {
    if (clean.endsWith("/README.md")) return `The README for ${title.replace(" / README", "")}.`;
    if (clean.endsWith("substrate-a/substrate.json")) return "The substrate manifest for federation example substrate A.";
    if (clean.endsWith("substrate-b/substrate.json")) return "The substrate manifest for federation example substrate B.";
    if (clean.endsWith("review-workspace/substrate.json")) return "The substrate manifest for the federation review workspace.";
    if (clean.endsWith("minimal-substrate/substrate.json")) return "The substrate manifest for the minimal substrate example.";
    if (clean.endsWith("/substrate.json")) return `The substrate manifest for ${title.replace(" / Substrate", "")}.`;
    if (clean.endsWith("/relationships.json")) return `The relationship list for ${title.replace(" / Relationships", "")}.`;
    if (clean.includes("/nodes/") && ext === ".json") return `A node record from ${clean.split("/nodes/")[0]}.`;
    if (clean.endsWith("compatibility-report.json")) return "The compatibility report for the federation example.";
    if (clean.endsWith("merge-report.json")) return "The merge report for the federation example.";
    if (clean.endsWith("substrate-diff.json")) return "The structural diff produced by comparing the federation example substrates.";
    if (clean.endsWith("author-profile.json")) return "The example author profile used by the minimal substrate fixture.";
    if (clean.endsWith("ro-crate-metadata.json")) return "The RO-Crate companion metadata for the minimal substrate example.";
    return `An example protocol artifact used by ${title.replace(/\s+\/\s+/g, " / ")}.`;
  }

  if (clean.startsWith("schemas/")) {
    if (clean.includes(".schema.")) {
      if (/\.schema\.v\d+\.\d+\.\d+\.json$/i.test(basename)) {
        return `The JSON Schema for ${titleLeaf}.`;
      }
      const schemaName = basename
        .replace(/\.schema\.json$/i, "")
        .replace(/[-_]+/g, " ")
        .trim()
        .toLowerCase();
      return `The JSON Schema for the ${schemaName}.`;
    }
    return `A canonical schema or registry artifact published as ${titleLeaf}.`;
  }

  if (clean.startsWith("specs/")) {
    return `A protocol specification covering ${titleLeaf}.`;
  }

  if (clean.startsWith("proposals/")) {
    return `A XanaNode proposal covering ${titleLeaf}.`;
  }

  if (clean.startsWith("governance/")) {
    return `A governance document covering ${titleLeaf}.`;
  }

  if (clean.startsWith("registry/")) {
    return `A registry artifact covering ${titleLeaf}.`;
  }

  if (ext === ".json" || ext === ".jsonld" || ext === ".webmanifest") {
    return `A machine-readable protocol artifact published as ${title}.`;
  }

  return `A protocol source artifact published as ${title}.`;
}

function protocolArtifactGroupSummary(group) {
  const clean = String(group || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (!clean || clean === "root") {
    return "The root protocol files shipped with XanaNode, including the main overview and legal policy files.";
  }
  if (clean === "contexts") return "The linked-data context files published by the XanaNode protocol.";
  if (clean === "examples") return "The bundled protocol examples used to teach substrate structure, federation, and review behavior.";
  if (clean === "governance") return "The governance documents that define how the protocol evolves and how disputes, extensions, and versioning are handled.";
  if (clean === "proposals") return "The proposal records for protocol changes, experiments, and accepted design decisions.";
  if (clean === "registry") return "The registry artifacts that list namespaces, canonical schemas, federation targets, and known implementations.";
  if (clean === "schemas") return "The canonical schemas and machine-readable validation artifacts published by the XanaNode protocol.";
  if (clean === "specs") return "The protocol specifications describing substrate behavior, interoperability, federation, and compatibility.";
  return `The protocol artifacts published under ${clean}/.`;
}

function protocolRawFileDocumentsSummary(relativePath) {
  const clean = String(relativePath || "").replace(/\\/g, "/");
  const title = protocolRawFileTitle(clean);

  if (clean === "README.md") return "The main protocol README belongs to the published XanaNode artifact set.";
  if (clean === "LICENSE.md") return "The protocol license belongs to the published XanaNode artifact set.";
  if (clean === "TRADEMARK.md") return "The trademark policy belongs to the published XanaNode artifact set.";
  if (clean === "NOTICE") return "The protocol notice file belongs to the published XanaNode artifact set.";

  if (clean.startsWith("schemas/")) return `${title} belongs to the published XanaNode schema set.`;
  if (clean.startsWith("specs/")) return `${title} belongs to the published XanaNode specification set.`;
  if (clean.startsWith("governance/")) return `${title} belongs to the published XanaNode governance set.`;
  if (clean.startsWith("proposals/")) return `${title} belongs to the published XanaNode proposal set.`;
  if (clean.startsWith("registry/")) return `${title} belongs to the published XanaNode registry set.`;
  if (clean.startsWith("examples/")) return `${title} belongs to the published XanaNode example set.`;
  if (clean.startsWith("contexts/")) return `${title} belongs to the published XanaNode linked-data context set.`;
  if (clean.startsWith("media/")) return `${title} belongs to the published XanaNode protocol media set.`;

  return `${title} belongs to the published XanaNode protocol artifact set.`;
}

function readProtocolRawText(relativePath) {
  const ext = path.extname(relativePath).toLowerCase();
  if (![".json", ".jsonld", ".md", ".txt", ".webmanifest", ""].includes(ext)) return "";
  const sourcePath = path.resolve(protocolRoot, relativePath);
  if (!sourcePath.startsWith(protocolRoot) || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) return "";
  try {
    return fs.readFileSync(sourcePath, "utf8");
  } catch {
    return "";
  }
}

function githubRepoUrl(repository) {
  return repository ? `https://github.com/${repository}` : "";
}

function implementationBuildMetadata(item, options = {}) {
  const metadata = {
    version: item.version || "",
    repository: item.repository || "",
    generated_at: buildTimestamp(options),
    built_by: "@xananode/core"
  };
  if (["kingc95/XanaNode-Core-SDK", "XanaNode/XanaNode-Core-SDK"].includes(item.repository)) {
    const coreMetadata = coreBuildMetadata(options);
    return {
      ...metadata,
      ...coreMetadata,
      dependencies: [
        ...(coreMetadata.dependencies || []),
        ...(item.consumes || []).map((name) => ({ name, relationship: "consumes" }))
      ]
    };
  }
  if (["kingc95/XanaNode", "XanaNode/XanaNode"].includes(item.repository)) {
    return {
      ...metadata,
      git_commit: gitValue(protocolRoot, ["rev-parse", "HEAD"]),
      git_branch: gitValue(protocolRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
      dependencies: []
    };
  }
  return {
    ...metadata,
    dependencies: (item.consumes || []).map((name) => ({ name, relationship: "consumes" }))
  };
}

function schemaRegistryNode(id, title, summary, subtype = "validation_rule", importance = 4, extra = {}) {
  return {
    id: `xananode.canonical:schema/${id}`,
    title,
    type: "schema",
    subtype,
    importance,
    summary,
    relationships: [],
    ...extra
  };
}

function schemaRegistryRelationship(source, target, type, summary, index = "") {
  return {
    id: `xananode.canonical:rel/${registrySlug(source)}-${type}-${registrySlug(target)}${index ? `-${index}` : ""}`,
    source,
    target,
    type,
    summary,
    weight: type === "defines" || type === "contains" ? 5 : 4,
    visibility: type === "contains" || type === "defines" ? "primary" : "secondary",
    asserted_at: assertedAt
  };
}

function projectionAssetSourcePath(assetPath = "") {
  const relative = String(assetPath || "").replace(/^assets\/projection\//, "media/projection/");
  const sourcePath = path.join(protocolRoot, relative);
  return fs.existsSync(sourcePath) ? sourcePath : "";
}

function protocolArtifactRightsStatus(relativePath = "") {
  const clean = String(relativePath || "").replaceAll("\\", "/");
  if (
    clean === "media/images/xananode-icon.svg" ||
    clean === "examples/minimal-substrate/assets/branding/xananode-icon.svg" ||
    clean === "media/images/favicon-16x16.png" ||
    clean === "media/images/favicon-32x32.png" ||
    clean === "media/images/favicon.ico" ||
    clean === "media/images/apple-touch-icon.png" ||
    clean === "media/images/android-chrome-192x192.png" ||
    clean === "media/images/android-chrome-512x512.png"
  ) {
    return "trademarked - see TRADEMARK.md for permissions and reuse restrictions";
  }
  return clean.startsWith("schemas/") || clean.startsWith("tools/") || clean.endsWith(".json")
    ? "Apache-2.0"
    : "CC-BY-4.0";
}

function projectionMediaNode(kind, value, title, assetPath, assetRole, summary) {
  const sourcePath = projectionAssetSourcePath(assetPath);
  return {
    id: projectionMediaNodeId(kind, value),
    title,
    type: "media",
    subtype: "projection_icon",
    alt: title,
    media_type: "image",
    mime_type: "image/svg+xml",
    asset_path: assetPath,
    asset_role: assetRole,
    source_url: sourcePath ? protocolSourceUrl(path.relative(protocolRoot, sourcePath).replaceAll("\\", "/")) : "",
    rights_status: "open-source",
    importance: 3,
    summary,
    relationships: []
  };
}

function buildRegistryContainerNodes() {
  return [
    schemaRegistryNode(
      "namespace-registry",
      "Namespace Registry",
      "The protocol registry of known namespace identifiers, owners, and extension vocabularies.",
      "governance_rule",
      5,
      { source_url: protocolSourceUrl("registry/namespaces.json") }
    ),
      schemaRegistryNode(
        "known-implementations-registry",
        "Known Implementations Registry",
        "The protocol registry of tools, renderers, validators, and substrates that declare XanaNode compatibility.",
        "governance_rule",
        4,
        { source_url: protocolSourceUrl("registry/known-implementations.json") }
      ),
      schemaRegistryNode(
        "federation-targets-registry",
        "Federation Targets Registry",
        "The protocol registry of known substrate repositories, mounted substrate targets, and recommended federation entry points.",
        "governance_rule",
        4,
        { source_url: protocolSourceUrl("registry/federation-targets.json") }
      ),
      schemaRegistryNode(
        "canonical-schemas-registry",
        "Canonical Schemas Registry",
        "The protocol registry that identifies canonical schema artifacts and their current versions.",
        "validation_rule",
      5,
      { source_url: protocolSourceUrl("registry/canonical-schemas.json") }
    ),
    schemaRegistryNode(
      "property-registry",
      "Property Registry",
      "The canonical registry of standardized open-ended node properties for dates, coordinates, money, measurements, and external identifiers.",
      "validation_rule",
      5,
      { source_url: protocolSourceUrl("schemas/xananode-property-registry.v0.1.0.json") }
    )
  ];
}

function buildRegistryTypeNodes() {
  const nodes = [];
  const relationships = [];
  const nodeTypesFile = latestRegistryFile("xananode-node-types");
  const relationshipTypesFile = latestRegistryFile("xananode-relationship-types");

  if (nodeTypesFile) {
    const registry = readJson(path.join(protocolSchemaRoot, nodeTypesFile));
    for (const item of registry.node_types || []) {
      const type = item.type;
      if (!type) continue;
      const nodeId = registryNodeId("node-type", type);
      nodes.push({
        id: nodeId,
        title: item.label || `${type} Node Type`,
        type: "schema",
        subtype: "node_type_schema",
        importance: item.core ? 5 : 3,
        summary: item.purpose || `The ${type} node type in the XanaNode node type registry.`,
        version: registry.version || "",
        registry_type: type,
        registry_namespace: item.namespace || "xananode",
        allowed_subtypes: item.allowed_subtypes || [],
        required_frontmatter: item.required_frontmatter || [],
        recommended_frontmatter: item.recommended_frontmatter || [],
        color: item.color,
        relationships: []
      });
      if (item.projection?.asset_path && projectionAssetSourcePath(item.projection.asset_path)) {
        const mediaNode = projectionMediaNode(
          "node-type",
          type,
          `${item.label || type} Projection Icon`,
          item.projection.asset_path,
          "node_type_projection_icon",
          `The canonical projection icon for the ${type} node type.`
        );
        nodes.push(mediaNode);
        relationships.push(schemaRegistryRelationship(
          nodeId,
          mediaNode.id,
          "has_primary_media",
          `The ${type} node type uses this projection icon as its primary type media.`
        ));
        relationships.push(schemaRegistryRelationship(
          mediaNode.id,
          nodeId,
          "represents",
          `This media asset represents the ${type} node type in graph projections.`
        ));
      }
      relationships.push({
        id: registryRelationshipId("node-type", type),
        source: "xananode.canonical:schema/node-type-registry",
        target: nodeId,
        type: "contains",
        summary: `The node type registry contains the ${type} node type.`,
        weight: item.core ? 5 : 3,
        visibility: item.core ? "primary" : "secondary",
        asserted_at: assertedAt
      });
      for (const subtype of item.allowed_subtypes || []) {
        const subtypeId = subtypeNodeId(type, subtype);
        nodes.push({
          id: subtypeId,
          title: `${item.label || type} subtype: ${String(subtype).replaceAll("_", " ")}`,
          type: "schema",
          subtype: "node_subtype_schema",
          importance: item.core ? 4 : 3,
          summary: `${subtype} is an allowed subtype of the ${type} node type.`,
          version: registry.version || "",
          registry_type: subtype,
          registry_namespace: item.namespace || "xananode",
          parent_node_type: type,
          relationships: []
        });
        relationships.push(schemaRegistryRelationship(
          nodeId,
          subtypeId,
          "contains",
          `The ${type} node type contains the ${subtype} subtype.`
        ));
        relationships.push(schemaRegistryRelationship(
          subtypeId,
          nodeId,
          "extension_of",
          `${subtype} is a subtype extension of ${type}.`
        ));
      }
    }
  }

  if (relationshipTypesFile) {
    const registry = readJson(path.join(protocolSchemaRoot, relationshipTypesFile));
    const declaredTypes = new Set((registry.relationship_types || []).map((item) => item.type).filter(Boolean));
    const categoryIds = new Map();
    const inverseTerms = new Map();
    for (const item of registry.relationship_types || []) {
      const type = item.type;
      if (!type) continue;
      if (item.category && !categoryIds.has(item.category)) {
        const categoryNodeId = registryNodeId("relationship-category", item.category);
        categoryIds.set(item.category, categoryNodeId);
        nodes.push({
          id: categoryNodeId,
          title: `${String(item.category).replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase())} Relationship Category`,
          type: "schema",
          subtype: "relationship_category_schema",
          importance: 4,
          summary: `The ${item.category} category groups relationship types with related meaning.`,
          version: registry.version || "",
          registry_type: item.category,
          registry_namespace: item.namespace || "xananode",
          color: item.color || "",
          inverse_color: item.inverse_color || "",
          line_style: item.line_style || "",
          inverse_line_style: item.inverse_line_style || "",
          relationships: []
        });
        const categoryProjectionPath = item.projection?.category_asset_path || `assets/projection/relationship-categories/${item.category}.svg`;
        if (projectionAssetSourcePath(categoryProjectionPath)) {
          const mediaNode = projectionMediaNode(
            "relationship-category",
            item.category,
            `${String(item.category).replaceAll("_", " ")} Relationship Category Projection Icon`,
            categoryProjectionPath,
            "relationship_category_projection_icon",
            `The canonical projection icon for the ${item.category} relationship category.`
          );
          nodes.push(mediaNode);
          relationships.push(schemaRegistryRelationship(
            categoryNodeId,
            mediaNode.id,
            "has_primary_media",
            `The ${item.category} relationship category uses this projection icon.`
          ));
          relationships.push(schemaRegistryRelationship(
            mediaNode.id,
            categoryNodeId,
            "represents",
            `This media asset represents the ${item.category} relationship category in projections.`
          ));
        }
        relationships.push(schemaRegistryRelationship(
          "xananode.canonical:schema/relationship-type-registry",
          categoryNodeId,
          "contains",
          `The relationship type registry contains the ${item.category} category.`
        ));
      }
      if (item.inverse && !declaredTypes.has(item.inverse) && !inverseTerms.has(item.inverse)) {
        inverseTerms.set(item.inverse, item);
      }
      const nodeId = registryNodeId("relationship-type", type);
      nodes.push({
        id: nodeId,
        title: item.label || `${type} Relationship Type`,
        type: "schema",
        subtype: "relationship_type_schema",
        importance: item.core ? 5 : 3,
        summary: item.meaning || `The ${type} relationship type in the XanaNode relationship type registry.`,
        version: registry.version || "",
        registry_type: type,
        registry_namespace: item.namespace || "xananode",
        category: item.category || "",
        directionality: item.directionality || "",
        inverse: item.inverse || "",
        color: item.color || "",
        inverse_color: item.inverse_color || "",
        line_style: item.line_style || "",
        inverse_line_style: item.inverse_line_style || "",
        default_weight: item.default_weight,
        default_visibility: item.default_visibility,
        relationships: []
      });
      if (item.projection?.asset_path && projectionAssetSourcePath(item.projection.asset_path)) {
        const mediaNode = projectionMediaNode(
          "relationship-type",
          type,
          `${item.label || type} Relationship Projection Icon`,
          item.projection.asset_path,
          "relationship_type_projection_icon",
          `The canonical projection icon for the ${type} relationship type.`
        );
        nodes.push(mediaNode);
        relationships.push(schemaRegistryRelationship(
          nodeId,
          mediaNode.id,
          "has_primary_media",
          `The ${type} relationship type uses this projection icon.`
        ));
        relationships.push(schemaRegistryRelationship(
          mediaNode.id,
          nodeId,
          "represents",
          `This media asset represents the ${type} relationship type in projection legends and catalogs.`
        ));
      }
      relationships.push({
        id: registryRelationshipId("relationship-type", type),
        source: "xananode.canonical:schema/relationship-type-registry",
        target: nodeId,
        type: "contains",
        summary: `The relationship type registry contains the ${type} relationship type.`,
        weight: item.core ? 5 : 3,
        visibility: item.core ? "primary" : "secondary",
        asserted_at: assertedAt
      });
      if (item.category && categoryIds.has(item.category)) {
        relationships.push(schemaRegistryRelationship(
          categoryIds.get(item.category),
          nodeId,
          "contains",
          `The ${item.category} relationship category contains ${type}.`
        ));
      }
      if (item.inverse) {
        relationships.push(schemaRegistryRelationship(
          nodeId,
          registryNodeId("relationship-type", item.inverse),
          "related_to",
          `${item.label || type} has inverse ${item.inverse}.`,
          "inverse"
        ));
      }
    }
    for (const [inverseType, sourceItem] of inverseTerms.entries()) {
      const nodeId = registryNodeId("relationship-type", inverseType);
      const sourceNodeId = registryNodeId("relationship-type", sourceItem.type);
      nodes.push({
        id: nodeId,
        title: `${inverseType.replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase())} Relationship Term`,
        type: "schema",
        subtype: "relationship_type_schema",
        importance: sourceItem.core ? 4 : 3,
        summary: `The ${inverseType} inverse relationship term derived from ${sourceItem.type}.`,
        version: registry.version || "",
        registry_type: inverseType,
        registry_namespace: sourceItem.namespace || "xananode",
        category: sourceItem.category || "",
        directionality: sourceItem.directionality || "",
        inverse: sourceItem.type || "",
        color: sourceItem.inverse_color || sourceItem.color || "",
        inverse_color: sourceItem.color || sourceItem.inverse_color || "",
        line_style: sourceItem.inverse_line_style || sourceItem.line_style || "",
        inverse_line_style: sourceItem.line_style || sourceItem.inverse_line_style || "",
        derived_inverse: true,
        default_weight: sourceItem.default_weight,
        default_visibility: sourceItem.default_visibility,
        relationships: []
      });
      relationships.push({
        id: registryRelationshipId("relationship-type", inverseType),
        source: "xananode.canonical:schema/relationship-type-registry",
        target: nodeId,
        type: "contains",
        summary: `The relationship type registry documents the ${inverseType} inverse relationship term.`,
        weight: sourceItem.core ? 4 : 3,
        visibility: "secondary",
        asserted_at: assertedAt
      });
      if (sourceItem.category && categoryIds.has(sourceItem.category)) {
        relationships.push(schemaRegistryRelationship(
          categoryIds.get(sourceItem.category),
          nodeId,
          "contains",
          `The ${sourceItem.category} relationship category contains the ${inverseType} inverse term.`
        ));
      }
      relationships.push(schemaRegistryRelationship(
        nodeId,
        sourceNodeId,
        "related_to",
        `${inverseType} is the inverse term for ${sourceItem.type}.`,
        "inverse"
      ));
    }
  }

  return { nodes, relationships };
}

function buildPropertyRegistryNodes() {
  const nodes = [];
  const relationships = [];
  const propertyRegistryFile = latestRegistryFile("xananode-property-registry");
  if (!propertyRegistryFile) return { nodes, relationships };
  const registry = readJson(path.join(protocolSchemaRoot, propertyRegistryFile));
  for (const item of registry.property_registry || []) {
    if (!item.id) continue;
    const nodeId = `xananode.canonical:schema/property-${registrySlug(item.id)}`;
    nodes.push({
      id: nodeId,
      title: item.label || item.id,
      type: "schema",
      subtype: "property_registry_entry",
      importance: 4,
      summary: item.description || `The ${item.id} property in the XanaNode property registry.`,
      registry_type: item.id,
      category: item.category || "",
      aliases: item.aliases || [],
      applies_to: item.applies_to || [],
      unit_system: item.unit_system || "",
      value_schema: item.value_schema || {},
      examples: item.examples || [],
      relationships: []
    });
    relationships.push(schemaRegistryRelationship(
      "xananode.canonical:schema/property-registry",
      nodeId,
      "contains",
      `The property registry contains the ${item.id} property.`
    ));
    for (const nodeType of item.applies_to || []) {
      relationships.push(schemaRegistryRelationship(
        nodeId,
        registryNodeId("node-type", nodeType),
        "uses",
        `${item.label || item.id} applies to ${nodeType} nodes.`
      ));
    }
  }
  return { nodes, relationships };
}

function buildProtocolMetadataRegistryNodes() {
  const nodes = buildRegistryContainerNodes();
  const relationships = [];

  const canonicalSchemasPath = path.join(registryRoot, "canonical-schemas.json");
  if (fs.existsSync(canonicalSchemasPath)) {
    const registry = readJson(canonicalSchemasPath);
    for (const item of registry.schemas || []) {
      if (!item.id) continue;
      const nodeId = `xananode.canonical:schema/canonical-schema-${registrySlug(item.id)}`;
      nodes.push({
        id: nodeId,
        title: canonicalSchemaTitle(item.id),
        type: "schema",
        subtype: "canonical_schema_record",
        importance: item.id.includes("xananode") || item.id.startsWith("substrate") ? 5 : 4,
        summary: `Canonical schema registry entry for ${item.id}.`,
        registry_type: item.id,
        version: item.version || "",
        schema_path: item.schema || "",
        artifact_path: item.path || "",
        source_url: protocolSourceUrl(item.schema || item.path || ""),
        relationships: []
      });
      relationships.push(schemaRegistryRelationship(
        "xananode.canonical:schema/canonical-schemas-registry",
        nodeId,
        "contains",
        `The canonical schemas registry contains the ${item.id} schema record.`
      ));
      if (item.id === "xananode-node-types") {
        relationships.push(schemaRegistryRelationship(nodeId, "xananode.canonical:schema/node-type-registry", "documents", "The canonical schema record documents the node type registry."));
      } else if (item.id === "xananode-relationship-types") {
        relationships.push(schemaRegistryRelationship(nodeId, "xananode.canonical:schema/relationship-type-registry", "documents", "The canonical schema record documents the relationship type registry."));
      } else if (item.id === "xananode-property-registry") {
        relationships.push(schemaRegistryRelationship(nodeId, "xananode.canonical:schema/property-registry", "documents", "The canonical schema record documents the property registry."));
      }
    }
  }

  const namespacesPath = path.join(registryRoot, "namespaces.json");
  if (fs.existsSync(namespacesPath)) {
    const registry = readJson(namespacesPath);
    for (const item of registry.namespaces || []) {
      if (!item.id) continue;
      const nodeId = `xananode.canonical:schema/namespace-${registrySlug(item.id)}`;
      nodes.push({
        id: nodeId,
        title: item.name || item.id,
        type: "schema",
        subtype: "namespace_record",
        importance: item.id === "xananode" ? 5 : 3,
        summary: item.description || `Namespace registry entry for ${item.id}.`,
        registry_type: item.id,
        schema_path: item.schema || "",
        example_path: item.example || "",
        relationships: []
      });
      relationships.push(schemaRegistryRelationship(
        "xananode.canonical:schema/namespace-registry",
        nodeId,
        "contains",
        `The namespace registry contains the ${item.id} namespace.`
      ));
      if (item.id === "xananode") {
        relationships.push(schemaRegistryRelationship(nodeId, "xananode.canonical:concept/xananode", "represents", "The xananode namespace represents XanaNode Core vocabulary."));
      }
    }
  }

  const implementationsPath = path.join(registryRoot, "known-implementations.json");
  if (fs.existsSync(implementationsPath)) {
    const registry = readJson(implementationsPath);
    for (const item of registry.implementations || []) {
      if (!item.name) continue;
      const nodeId = `xananode.canonical:project/${registrySlug(item.name)}`;
      nodes.push({
        id: nodeId,
        title: item.name,
        type: "project",
        subtype: item.type || "implementation",
        importance: item.status === "active" ? 4 : 3,
        summary: item.description || `${item.name} implementation registry entry.`,
        status: item.status || "",
        source_url: item.url || "",
        repository: item.repository || "",
        protocol_role: item.protocol_role || "",
        consumes: item.consumes || [],
        related_protocol_artifacts: item.related_protocol_artifacts || [],
        relationships: []
      });
      relationships.push(schemaRegistryRelationship(
        "xananode.canonical:schema/known-implementations-registry",
        nodeId,
        "contains",
        `The known implementations registry contains ${item.name}.`
      ));
      relationships.push(schemaRegistryRelationship(
        nodeId,
        "xananode.canonical:concept/substrate-projection-layer",
        "implements",
        `${item.name} implements a XanaNode projection or tooling role.`
      ));
    }
  }

  return { nodes, relationships };
}

function buildSoftwareStackNodes(options = {}) {
  const nodes = [];
  const relationships = [];
  const implementationsPath = path.join(registryRoot, "known-implementations.json");
  if (!fs.existsSync(implementationsPath)) return { nodes, relationships };
  const registry = readJson(implementationsPath);

  for (const item of registry.implementations || []) {
    if (!item.name) continue;
    const projectId = `xananode.canonical:project/${registrySlug(item.name)}`;
    const repoId = item.canonical_repository_node_id || `xananode.canonical:source/repository-${registrySlug(item.repository || item.name)}`;
    const buildMetadata = implementationBuildMetadata(item, options);

    nodes.push({
      id: repoId,
      title: `${item.name} Repository`,
      type: "source",
      subtype: "git_repository",
      importance: item.status === "active" ? 4 : 3,
      summary: `Public Git repository for ${item.name}.`,
      source_url: item.url || githubRepoUrl(item.repository),
      repository: item.repository || "",
      rights_status: "external",
      relationships: []
    });
    relationships.push(schemaRegistryRelationship(
      repoId,
      projectId,
      "documents",
      `${item.name} is documented and versioned in its public repository.`
    ));

    nodes.push({
      id: projectId,
      title: item.name,
      type: "project",
      subtype: item.type || "implementation",
      importance: item.status === "active" ? 4 : 3,
      summary: item.description || `${item.name} implementation registry entry.`,
      status: item.status || "",
      source_url: item.url || "",
      repository: item.repository || "",
      protocol_role: item.protocol_role || "",
      software_version: item.version || "",
      build_metadata: buildMetadata,
      consumes: item.consumes || [],
      related_protocol_artifacts: item.related_protocol_artifacts || [],
      relationships: []
    });

    for (const [index, name] of (item.consumes || []).entries()) {
      const componentId = `xananode.canonical:technology/${registrySlug(item.name)}-component-${registrySlug(name)}`;
      nodes.push({
        id: componentId,
        title: `${item.name}: ${name}`,
        type: "technology",
        subtype: "software_component",
        importance: 3,
        summary: `${item.name} consumes or depends on ${name}.`,
        component_of: projectId,
        relationships: []
      });
      relationships.push(schemaRegistryRelationship(
        projectId,
        componentId,
        "uses",
        `${item.name} uses ${name}.`,
        `component-${index}`
      ));
    }

    for (const [index, artifact] of (item.related_protocol_artifacts || []).entries()) {
      const artifactPath = String(artifact || "").replace(/^\.\.\//, "");
      if (!shouldElevateProtocolRawFileToNode(artifactPath)) continue;
      const artifactId = protocolArtifactReferenceId(artifactPath);
      if (!artifactId) continue;
      relationships.push(schemaRegistryRelationship(
        projectId,
        artifactId,
        "uses",
        `${item.name} uses ${artifactPath}.`,
        `artifact-${index}`
      ));
    }
  }

  return { nodes, relationships };
}

function canonicalProjectIdForFederationNamespace(namespace = "") {
  const value = String(namespace || "").trim();
  if (value === "xananode.protocol") return "xananode.canonical:project/xananode-protocol";
  if (value === "xananode.core") return "xananode.canonical:project/xananode-core-sdk";
  if (value === "xananode.workspace") return "xananode.canonical:project/xananode-workspace";
  if (value === "xananode.studio") return "xananode.canonical:project/xananode-studio";
  if (value === "xananode.mobile") return "xananode.canonical:project/xananode-mobile";
  if (value === "xananode.hugo") return "xananode.canonical:project/xananode-hugo-theme";
  return "";
}

function canonicalProjectTitleForFederationNamespace(namespace = "") {
  const value = String(namespace || "").trim();
  if (value === "xananode.protocol") return "XanaNode Protocol";
  if (value === "xananode.core") return "XanaNode Core SDK";
  if (value === "xananode.workspace") return "XanaNode Workspace";
  if (value === "xananode.studio") return "XanaNode Studio";
  if (value === "xananode.mobile") return "XanaNode Mobile";
  if (value === "xananode.hugo") return "XanaNode Hugo Theme";
  return "";
}

function buildFederationTargetNodes() {
  const nodes = [];
  const relationships = [];
  const federationTargetsPath = path.join(protocolRoot, "registry", "federation-targets.json");
  if (!fs.existsSync(federationTargetsPath)) return { nodes, relationships };
  const registry = readJson(federationTargetsPath);

  for (const item of registry.federation_targets || []) {
    if (!item.id || !item.name || !item.namespace || !item.repository?.url) continue;
    const nodeId = `xananode.canonical:source/federated-substrate-${registrySlug(item.id)}`;
    const projectId = canonicalProjectIdForFederationNamespace(item.namespace);
    const projectTitle = canonicalProjectTitleForFederationNamespace(item.namespace);
    const title = item.name.endsWith("Substrate") ? item.name : `${item.name} Substrate`;
    nodes.push({
      id: nodeId,
      title,
      type: "source",
      subtype: "federated_substrate",
      importance: item.status === "canonical" ? 5 : item.status === "official" ? 4 : 3,
      summary: item.description || `${item.name} is a federated substrate target in the XanaNode registry.`,
      namespace: item.namespace,
      status: item.status || "",
      recommended_mode: item.recommended_mode || "",
      source_url: item.homepage || item.repository.url,
      repository: item.repository.url,
      repository_branch: item.repository.default_branch || "main",
      substrate_path: item.repository.substrate_path || "",
      licenses: item.licenses || [],
      rights_status: "external",
      relationships: []
    });
    relationships.push(schemaRegistryRelationship(
      "xananode.canonical:schema/federation-targets-registry",
      nodeId,
      "contains",
      `The federation targets registry contains the ${item.name} substrate entry.`
    ));

    if (projectId) {
      relationships.push(schemaRegistryRelationship(
        nodeId,
        projectId,
        "documents",
        `${title} is the actual federated substrate source for ${projectTitle || item.name}.`
      ));
    }
  }

  return { nodes, relationships };
}

function buildStackFederationNodes() {
  const nodes = [
    {
      id: "xananode.canonical:concept/embedded-example-namespaces",
      title: "Embedded Example Namespaces",
      type: "concept",
      subtype: "composition_pattern",
      importance: 4,
      summary: "The canonical substrate carries small embedded teaching namespaces directly inside its own bundle without pretending they are live mounted external substrates.",
      content: "The canonical substrate includes preserved namespaced records from example.minimal, example.researcher_a, and example.researcher_b. They are embedded so readers and tools can inspect small substrate structure and federation patterns in one portable bundle. That is different from the real stack-layer substrate sources, which are represented as independently versioned federation targets.",
      relationships: []
    },
    {
      id: "xananode.canonical:concept/self-federating-stack",
      title: "Self-Federating Stack",
      type: "concept",
      subtype: "architecture_pattern",
      importance: 5,
      summary: "The XanaNode stack is federated because its major layers are represented as independently versioned substrates that can still interoperate as one system.",
      content: "The stack itself is federated. Protocol, Core, Workspace, Studio, Mobile, Hugo, Canonical, Alphabet, and Lineage are all represented as distinct substrates or substrate targets with their own namespace, repository, transport shape, and governance path. The canonical bundle also carries embedded teaching namespaces for inspection and testing, but those are not the same thing as the real stack-layer substrate sources. Together, these patterns show that each layer can stand on its own while the layers can still be mounted, compared, validated, projected, and carried together without collapsing into one monolithic blob.",
      relationships: []
    },
    {
      id: "xananode.canonical:concept/addressable-fragment-selectors",
      title: "Addressable Fragment Selectors",
      type: "concept",
      subtype: "method",
      importance: 5,
      summary: "Selectors carry the precise in-source chunking detail for a fragment, while the tumbler preserves the durable address of the exact source version and fragment version.",
      content: "A XanaNode fragment is not limited to a paragraph block. The same tumbler model can point to a quoted sentence, a character range, a word range, a page region, an image region, or an audio/video time span.\n\nThe durable identity comes from the versioned fragment tumbler. The selector explains how the implementation found or preserved that exact span inside the source version. That is how XanaNode gets closer to Nelson's finer-grained reuse model without inventing a separate address family for each medium.",
      relationships: []
    },
    {
      id: "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
      title: "The XanaNode stack demonstrates federation through layer substrates",
      type: "claim",
      subtype: "architectural_claim",
      importance: 5,
      summary: "The major XanaNode layers are published as their own substrate sources, so the stack records federation in live substrate targets rather than only describing it in prose.",
      content: "Protocol, Core, Workspace, Studio, Mobile, and Hugo each publish or point to their own substrate source. The canonical substrate can therefore link to real substrate targets for the stack, not only to prose about the stack. This is a stronger proof than a diagram alone because each layer is addressable, versionable, and independently federatable.",
      relationships: []
    },
    {
      id: "xananode.canonical:claim/canonical-assembles-federated-stack-layer-substrates",
      title: "The canonical substrate assembles federated stack-layer substrates",
      type: "claim",
      subtype: "implementation_claim",
      importance: 5,
      summary: "The canonical substrate is no longer only a monolithic description of XanaNode; it explicitly points to the real stack-layer substrate sources that make the system work.",
      content: "The canonical substrate should teach that the stack is composed, not merely listed. Its project nodes describe the layers, and its federated substrate source nodes point at the real repositories and substrate roots for those layers. That lets people inspect the stack as a working federation of independently authored and versioned parts instead of assuming the canonical bundle is only a flat merge.",
      relationships: []
    },
    {
      id: "xananode.canonical:claim/canonical-distinguishes-embedded-examples-from-federated-sources",
      title: "The canonical substrate distinguishes embedded examples from federated sources",
      type: "claim",
      subtype: "clarification_claim",
      importance: 5,
      summary: "Embedded teaching namespaces inside the canonical bundle are different from the real stack-layer substrate sources represented as federation targets.",
      content: "The canonical bundle contains several kinds of composition at once. Namespaces such as example.minimal, example.researcher_a, and example.researcher_b are embedded inside the bundle for teaching, testing, and portable inspection. By contrast, the Protocol, Core, Workspace, Studio, Mobile, and Hugo substrate entries point to real independently versioned substrate sources. That distinction matters because it tells readers what is bundled here and what exists as its own substrate outside the bundle.",
      relationships: []
    },
    {
      id: "xananode.canonical:claim/fragments-can-address-ranges-timecodes-and-media-regions",
      title: "Fragments can address ranges, timecodes, and media regions",
      type: "claim",
      subtype: "definition",
      importance: 5,
      summary: "XanaNode fragments can point to granular spans such as quoted text, word ranges, timecoded audio/video segments, and other media-native chunks, not only paragraph blocks.",
      content: "The protocol already separates durable addressing from extraction detail. The tumbler identifies the exact fragment and source version. The selector describes how to locate the chunk inside that source version. That lets a fragment represent a quoted sentence, a word or character range, a page region, or a timecoded media segment while preserving one interoperable transclusion model.",
      relationships: []
    },
    {
      id: "xananode.canonical:concept/non-destructive-merge-review",
      title: "Non-Destructive Merge Review",
      type: "concept",
      subtype: "federation_pattern",
      importance: 5,
      summary: "A federation pass should surface overlap, compatibility, and candidate mappings without silently collapsing distinct local nodes.",
      content: "XanaNode merge behavior is review-first. A federation pass can detect overlap, record possible matches, score compatibility, and show a structural diff without pretending two authors meant exactly the same thing. That is why merge reports, compatibility reports, and diffs are protocol artifacts in their own right: they let tools expose the overlap before any permanent collapse or absorption happens.",
      relationships: []
    },
    {
      id: "xananode.canonical:claim/possible-match-preserves-local-identity-until-review",
      title: "A possible match preserves local identity until review",
      type: "claim",
      subtype: "federation_claim",
      importance: 5,
      summary: "Overlap can be recorded as a possible match while both local concepts remain intact pending human review.",
      content: "Knowledge Substrate and Memory Substrate are similar enough to map but not safe to collapse automatically. The merge report records a possible match, the compatibility report says the two substrates can be analyzed together, and the diff records the added nodes and relationships. None of those artifacts overwrites either author's local node. That is the intended merge posture.",
      relationships: []
    },
    {
      id: "xananode.canonical:trail/federated-stack-proof",
      title: "Federated Stack Proof",
      type: "trail",
      subtype: "evidence_path",
      importance: 5,
      summary: "A short trail showing that the XanaNode stack proves federation by publishing its own layers as interoperable substrates.",
      content: "Follow the stack from the protocol substrate into Core, then outward into Workspace, Studio, Mobile, and Hugo. The canonical substrate points to each real layer as a federated substrate source, while also carrying embedded example namespaces that teach the same federation patterns in a portable local bundle. Together these show that the stack is not one giant opaque application. It is a federation of layers that remain interoperable without surrendering identity.",
      nodes: [
        "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
        "xananode.canonical:source/federated-substrate-xananode.protocol",
        "xananode.canonical:source/federated-substrate-xananode.core"
      ],
      branches: [
        {
          after: "xananode.canonical:source/federated-substrate-xananode.core",
          prompt: "Which downstream route do you want to follow from Core?",
          choices: [
            {
              label: "Desktop authoring route",
              summary: "Follow Core through Workspace into Studio and back to the canonical substrate.",
              nodes: [
                "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
                "xananode.canonical:source/federated-substrate-xananode.protocol",
                "xananode.canonical:source/federated-substrate-xananode.core",
                "xananode.canonical:source/federated-substrate-xananode.workspace",
                "xananode.canonical:source/federated-substrate-xananode.studio",
                "xananode.canonical:source/federated-substrate-xananode.canonical"
              ]
            },
            {
              label: "Mobile capture route",
              summary: "Follow Core through Workspace into Mobile and back to the canonical substrate.",
              nodes: [
                "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
                "xananode.canonical:source/federated-substrate-xananode.protocol",
                "xananode.canonical:source/federated-substrate-xananode.core",
                "xananode.canonical:source/federated-substrate-xananode.workspace",
                "xananode.canonical:source/federated-substrate-xananode.mobile",
                "xananode.canonical:source/federated-substrate-xananode.canonical"
              ]
            },
            {
              label: "Public projection route",
              summary: "Follow Core into Hugo and then to the canonical public projection.",
              nodes: [
                "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
                "xananode.canonical:source/federated-substrate-xananode.protocol",
                "xananode.canonical:source/federated-substrate-xananode.core",
                "xananode.canonical:source/federated-substrate-xananode.hugo",
                "xananode.canonical:source/federated-substrate-xananode.canonical"
              ]
            }
          ]
        }
      ],
      relationships: []
    },
    {
      id: "xananode.canonical:trail/federation-merge-proof",
      title: "Federation Merge Proof",
      type: "trail",
      subtype: "evidence_path",
      importance: 5,
      summary: "A short trail showing how XanaNode records overlap between two substrates without flattening their differences.",
      content: "This trail walks through the federation example itself. Start with the two local concepts, follow the possible-match overlap, then inspect the merge report, compatibility report, and diff. The important point is that the protocol does not force one concept to replace the other. It makes the overlap explicit, reviewable, and preservable.",
      nodes: [
        "example.researcher_a:concept/knowledge-substrate",
        "example.researcher_b:concept/memory-substrate",
        "xananode.canonical:claim/possible-match-preserves-local-identity-until-review",
        "xananode.canonical:schema/protocol-artifact-examples-federation-example-merge-report.json",
        "xananode.canonical:schema/protocol-artifact-examples-federation-example-compatibility-report.json",
        "xananode.canonical:schema/protocol-artifact-examples-federation-example-substrate-diff.json"
      ],
      relationships: []
    }
  ];

  const relationships = [
    schemaRegistryRelationship(
      "xananode.canonical:concept/embedded-example-namespaces",
      "xananode.canonical:concept/self-federating-stack",
      "supports",
      "Embedded example namespaces support the self-federating stack concept by showing bundled teaching-scale federation."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:concept/self-federating-stack",
      "xananode.canonical:concept/xananode",
      "explains",
      "The self-federating stack concept explains XanaNode at the architectural level."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:concept/self-federating-stack",
      "xananode.canonical:concept/substrate-projection-layer",
      "supports",
      "The self-federating stack concept supports the idea that projection layers are only one part of a wider substrate ecosystem."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:concept/addressable-fragment-selectors",
      "xananode.canonical:concept/xananode",
      "explains",
      "Addressable fragment selectors explain how XanaNode supports fine-grained reuse across many media."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:concept/non-destructive-merge-review",
      "xananode.canonical:concept/self-federating-stack",
      "explains",
      "Non-destructive merge review explains how a self-federating stack can compare and combine substrates without forced collapse."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/fragments-can-address-ranges-timecodes-and-media-regions",
      "xananode.canonical:concept/addressable-fragment-selectors",
      "supports",
      "This claim supports the fragment selector concept."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/possible-match-preserves-local-identity-until-review",
      "xananode.canonical:concept/non-destructive-merge-review",
      "supports",
      "This claim supports the concept of non-destructive merge review."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/possible-match-preserves-local-identity-until-review",
      "xananode.canonical:concept/self-federating-stack",
      "supports",
      "This claim supports the broader self-federating stack concept."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/fragments-can-address-ranges-timecodes-and-media-regions",
      "xananode.canonical:claim/copy-paste-breaks-lineage",
      "explains",
      "Fine-grained fragment addressing helps explain one answer to the copy-paste lineage problem."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
      "xananode.canonical:concept/self-federating-stack",
      "supports",
      "This claim supports the self-federating stack concept."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/canonical-assembles-federated-stack-layer-substrates",
      "xananode.canonical:concept/self-federating-stack",
      "supports",
      "This claim supports the self-federating stack concept."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/canonical-distinguishes-embedded-examples-from-federated-sources",
      "xananode.canonical:concept/embedded-example-namespaces",
      "supports",
      "This claim supports the concept of embedded example namespaces."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/canonical-distinguishes-embedded-examples-from-federated-sources",
      "xananode.canonical:concept/self-federating-stack",
      "supports",
      "This claim also supports the self-federating stack concept by clarifying what is embedded versus externally federated."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
      "xananode.canonical:concept/xananode",
      "supports",
      "This claim says the stack itself is a live example of XanaNode's federation model."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/canonical-assembles-federated-stack-layer-substrates",
      "xananode.canonical:essay/what-is-xananode",
      "supports",
      "This claim supports the main explanatory essay about XanaNode."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/canonical-distinguishes-embedded-examples-from-federated-sources",
      "xananode.canonical:essay/what-is-xananode",
      "supports",
      "This claim helps the main explanatory essay distinguish bundled examples from real federated layer sources."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federated-stack-proof",
      "xananode.canonical:concept/self-federating-stack",
      "explains",
      "The trail explains the self-federating stack concept."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federated-stack-proof",
      "xananode.canonical:concept/embedded-example-namespaces",
      "supports",
      "The trail also supports the concept of embedded example namespaces."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federation-merge-proof",
      "xananode.canonical:concept/non-destructive-merge-review",
      "explains",
      "The trail explains the idea of non-destructive merge review."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federation-merge-proof",
      "xananode.canonical:claim/possible-match-preserves-local-identity-until-review",
      "starts_with",
      "The trail begins with the claim that possible matches preserve local identity until review."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federation-merge-proof",
      "example.researcher_a:concept/knowledge-substrate",
      "continues_to",
      "The trail continues into Researcher A's local concept."
    ),
    schemaRegistryRelationship(
      "example.researcher_a:concept/knowledge-substrate",
      "example.researcher_b:concept/memory-substrate",
      "possible_match",
      "The federation example records a possible match between the two local concepts without collapsing them."
    ),
    schemaRegistryRelationship(
      "example.researcher_b:concept/memory-substrate",
      "xananode.canonical:schema/protocol-artifact-examples-federation-example-merge-report.json",
      "documents",
      "The merge report records the reviewable mapping between the two local concepts."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:schema/protocol-artifact-examples-federation-example-merge-report.json",
      "xananode.canonical:schema/protocol-artifact-examples-federation-example-compatibility-report.json",
      "continues_to",
      "The merge review continues from the merge report to the compatibility report."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:schema/protocol-artifact-examples-federation-example-compatibility-report.json",
      "xananode.canonical:schema/protocol-artifact-examples-federation-example-substrate-diff.json",
      "continues_to",
      "The merge review continues from the compatibility report to the structural diff."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federated-stack-proof",
      "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
      "starts_with",
      "The trail begins with the claim that the stack demonstrates federation through layer substrates."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:trail/federated-stack-proof",
      "xananode.canonical:claim/canonical-distinguishes-embedded-examples-from-federated-sources",
      "continues_to",
      "The trail continues by clarifying the difference between embedded examples and real federated substrate sources."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:claim/stack-demonstrates-federation-through-layer-substrates",
      "xananode.canonical:source/federated-substrate-xananode.protocol",
      "requires",
      "The proof begins with the protocol substrate as the shared contract."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.protocol",
      "xananode.canonical:source/federated-substrate-xananode.core",
      "continues_to",
      "The stack proof continues from the protocol substrate to the Core substrate."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.core",
      "xananode.canonical:source/federated-substrate-xananode.workspace",
      "continues_to",
      "The stack proof continues from the Core substrate to the Workspace substrate."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.workspace",
      "xananode.canonical:source/federated-substrate-xananode.studio",
      "continues_to",
      "The stack proof continues from Workspace to Studio."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.workspace",
      "xananode.canonical:source/federated-substrate-xananode.mobile",
      "continues_to",
      "The stack proof also continues from Workspace to Mobile."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.core",
      "xananode.canonical:source/federated-substrate-xananode.hugo",
      "continues_to",
      "The stack proof also continues from Core to the Hugo projection layer substrate."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.studio",
      "xananode.canonical:source/federated-substrate-xananode.canonical",
      "arrives_at",
      "Studio can participate in producing and editing the canonical substrate."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.mobile",
      "xananode.canonical:source/federated-substrate-xananode.canonical",
      "arrives_at",
      "Mobile capture can eventually federate back into the canonical substrate."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.hugo",
      "xananode.canonical:source/federated-substrate-xananode.canonical",
      "arrives_at",
      "Hugo projects the canonical substrate as a public readable lens."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:source/federated-substrate-xananode.canonical",
      "xananode.canonical:claim/canonical-assembles-federated-stack-layer-substrates",
      "supports",
      "The canonical substrate source supports the claim that canonical now assembles federated stack-layer substrates."
    ),
    schemaRegistryRelationship(
      "example.minimal:trail/start-here",
      "xananode.canonical:concept/embedded-example-namespaces",
      "demonstrates",
      "The embedded minimal namespace records a small teaching substrate inside the canonical bundle."
    ),
    schemaRegistryRelationship(
      "example.researcher_a:concept/knowledge-substrate",
      "xananode.canonical:concept/embedded-example-namespaces",
      "demonstrates",
      "Researcher A demonstrates an embedded example namespace used for federation patterns."
    ),
    schemaRegistryRelationship(
      "example.researcher_b:concept/memory-substrate",
      "xananode.canonical:concept/embedded-example-namespaces",
      "demonstrates",
      "Researcher B demonstrates an embedded example namespace used for federation patterns."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:concept/self-federating-stack",
      "xananode.canonical:schema/federation-targets-registry",
      "requires",
      "The self-federating stack depends on explicit federation target records."
    ),
    schemaRegistryRelationship(
      "xananode.canonical:concept/self-federating-stack",
      "xananode.canonical:schema/known-implementations-registry",
      "requires",
      "The self-federating stack also depends on implementation registry records."
    )
  ];

  return { nodes, relationships };
}

function canonicalFaqNode(id, title, summary, content, extra = {}) {
  return {
    id: `xananode.canonical:question/${id}`,
    title,
    type: "question",
    subtype: "faq",
    importance: 5,
    summary,
    content,
    relationships: [],
    ...extra
  };
}

function buildCanonicalFaqNodes() {
  const entries = [
    {
      node: canonicalFaqNode(
      "is-xananode-a-real-working-stack",
      "Is XanaNode a real working stack?",
      "Yes. XanaNode has a protocol, Core SDK, Workspace layer, Studio authoring application, Mobile capture companion, and Hugo projection layer that work together.",
      "XanaNode is not only a design idea. The current stack includes protocol schemas and governance rules, a Core SDK for validation and pack building, Workspace for local substrate handling, Studio for desktop authoring, Mobile for capture-first substrate intake, and Hugo for static public projection. The pieces are versioned so a reader can trace what each part does and why it exists."
      ),
      links: [
        { type: "explains", target: "xananode.canonical:concept/xananode", summary: "This FAQ explains XanaNode as a working stack." },
        { type: "requires", target: "xananode.canonical:project/xananode-protocol", summary: "The protocol defines the shared rules." },
        { type: "requires", target: "xananode.canonical:project/xananode-core-sdk", summary: "Core validates and builds protocol artifacts." },
        { type: "uses", target: "xananode.canonical:project/xananode-hugo-theme", summary: "Hugo renders a public read-only projection." },
        { type: "uses", target: "xananode.canonical:project/xananode-studio", summary: "Studio provides local-first authoring." },
        { type: "uses", target: "xananode.canonical:project/xananode-mobile", summary: "Mobile provides capture-first intake and portable substrate handoff." }
      ]
    },
    {
      node: canonicalFaqNode(
      "how-do-i-use-xananode-myself",
      "How do I use XanaNode myself?",
      "Start with a substrate, add nodes and typed relationships, validate it with Core, and project or capture it with tools such as Studio, Mobile, or Hugo.",
      "A user can begin with a small question, claim, source, or trail. Core can initialize a substrate, validate nodes and relationships, generate review suggestions, and build bundles. Mobile can capture notes, files, URLs, and field media into a compliant working substrate. Studio can open a substrate as a local working copy so authors can edit without pretending they own someone else's substrate. Hugo can mount or import validated substrate data for a public website."
      ),
      links: [
        { type: "explains", target: "xananode.canonical:concept/xananode", summary: "The FAQ explains how to begin using XanaNode." },
        { type: "requires", target: "xananode.canonical:project/xananode-core-sdk", summary: "Core provides validation and pack creation." },
        { type: "uses", target: "xananode.canonical:project/xananode-hugo-theme", summary: "Hugo is one projection option." },
        { type: "uses", target: "xananode.canonical:project/xananode-studio", summary: "Studio is the desktop authoring option." },
        { type: "uses", target: "xananode.canonical:project/xananode-mobile", summary: "Mobile is the field capture option." }
      ]
    },
    {
      node: canonicalFaqNode(
      "who-made-xananode",
      "Who made XanaNode?",
      "XanaNode is authored by Christian Siefen. Built By Bots remains part of the project's historical lineage, but XanaNode.com is the long-term public home of the work.",
      "The canonical project substrate identifies Christian Siefen as the human author of XanaNode. It also preserves historical lineage records, including the temporary Built By Bots bridge period, the current XanaNode.com domain, the public repositories, branding, and support links. That provenance matters because people should be able to trace who authored a substrate, how the public identity evolved, and where project work now lives."
      ),
      links: [
        { type: "explains", target: "xananode.canonical:concept/xananode", summary: "The FAQ question is about XanaNode authorship." },
        { type: "documents", target: "xananode.canonical:person/christian-siefen", summary: "Christian Siefen is the human author of the project substrate." },
        { type: "documents", target: "xananode.canonical:organization/built-by-bots", summary: "Built By Bots remains in the canonical substrate as historical lineage context, not as the current public identity of XanaNode." }
      ]
    },
    {
      node: canonicalFaqNode(
      "why-does-xananode-exist",
      "Why does XanaNode exist?",
      "XanaNode exists to preserve relationships, provenance, disagreement, lineage, and reusable fragments as durable knowledge structure.",
      "A normal website can publish text. XanaNode publishes the relationships behind the text. It is meant for authored knowledge substrates where sources, claims, trails, versions, transclusions, conflicts, and projection layers remain inspectable instead of disappearing into a flat page."
      ),
      links: [
        { type: "explains", target: "xananode.canonical:concept/xananode", summary: "The FAQ question explains the purpose of XanaNode." },
        { type: "explains", target: "xananode.canonical:essay/what-is-xananode", summary: "The essay gives a longer explanation of the project." },
        { type: "supports", target: "xananode.canonical:concept/substrate-projection-layer", summary: "Projection layers are one reason the substrate model exists." }
      ]
    },
    {
      node: canonicalFaqNode(
      "how-do-sharing-rules-work",
      "How do sharing rules work?",
      "Nodes are shareable by default, but a substrate can exclude individual nodes, relationships, trails, or selected groups from shared exports.",
      "XanaNode assumes portability unless an author says otherwise. A private workspace can hold a large substrate while its pack export omits sensitive records. Sharing rules can live on the substrate manifest or on individual nodes, and official tools must respect those rules before publishing, exporting, mounting, or federating records."
      ),
      links: [
        { type: "documents", target: "xananode.canonical:schema/canonical-schema-substrate-node", summary: "Node records can carry node-level sharing rules." },
        { type: "documents", target: "xananode.canonical:schema/canonical-schema-substrate-manifest", summary: "The substrate manifest can carry default and selector-based sharing policy." },
        { type: "requires", target: "xananode.canonical:project/xananode-core-sdk", summary: "Core enforces sharing policy during pack building and exports." }
      ]
    }
  ];

  const relationships = [];
  for (const entry of entries) {
    for (const [index, relationship] of (entry.links || []).entries()) {
      relationships.push(schemaRegistryRelationship(
        entry.node.id,
        relationship.target,
        relationship.type,
        relationship.summary,
        `faq-${index}`
      ));
    }
  }
  return { nodes: entries.map((entry) => entry.node), relationships };
}

function buildProtocolRawFileNodes() {
  const nodes = [];
  const relationships = [];
  const groupIds = new Map();
  const files = listProtocolRawFiles();

  for (const relativePath of files) {
    if (!shouldElevateProtocolRawFileToNode(relativePath)) continue;
    const top = relativePath.includes("/") ? relativePath.split("/")[0] : "root";
    const groupId = top === "root"
      ? "xananode.canonical:schema/protocol-artifact-root"
      : `xananode.canonical:schema/protocol-artifact-${registrySlug(top)}`;
    if (!groupIds.has(top)) {
      groupIds.set(top, groupId);
      nodes.push({
        id: groupId,
        title: top === "root" ? "Protocol Root Files" : `Protocol ${protocolRawFileTitle(top)}`,
        type: "schema",
        subtype: "protocol_artifact_group",
        importance: 3,
        summary: protocolArtifactGroupSummary(top),
        artifact_path: top === "root" ? "" : `${top}/`,
        source_url: top === "root" ? protocolSourceUrl("") : protocolSourceUrl(`${top}/`),
        relationships: []
      });
      relationships.push(schemaRegistryRelationship(
        "xananode.canonical:concept/protocol-artifacts",
        groupId,
        "contains",
        top === "root"
          ? "Protocol Artifacts includes the root protocol files group."
          : `Protocol Artifacts includes the ${top} artifact group.`,
        `raw-group-${registrySlug(top)}`
      ));
    }

    const kind = protocolRawFileKind(relativePath);
    const nodeId = `xananode.canonical:${kind.type}/protocol-artifact-${registrySlug(relativePath)}`;
    const rawText = readProtocolRawText(relativePath);
    const node = {
      id: nodeId,
      title: protocolRawFileTitle(relativePath),
      type: kind.type,
      subtype: kind.subtype,
      importance: relativePath === "README.md" || relativePath.startsWith("schemas/") || relativePath.startsWith("specs/") ? 4 : 3,
      summary: protocolRawFileSummary(relativePath),
      artifact_path: relativePath,
      source_url: protocolSourceUrl(relativePath),
      ...(kind.type === "media" && /xananode-icon\.svg$/i.test(relativePath) ? { alt: "XanaNode logo" } : {}),
      media_type: kind.media_type,
      mime_type: kind.mime_type,
      asset_role: "canonical_raw_source",
      rights_status: protocolArtifactRightsStatus(relativePath),
      relationships: []
    };
    if (rawText) node.body = rawText;
    nodes.push(node);
    relationships.push(schemaRegistryRelationship(
      groupId,
      nodeId,
      "contains",
      `${top === "root" ? "Protocol Root Files" : `Protocol ${protocolRawFileTitle(top)}`} includes ${protocolRawFileTitle(relativePath)}.`,
      `raw-file-${registrySlug(relativePath)}`
    ));
    relationships.push(schemaRegistryRelationship(
      nodeId,
      "xananode.canonical:concept/protocol-artifacts",
      "documents",
      protocolRawFileDocumentsSummary(relativePath),
      `raw-file-docs-${registrySlug(relativePath)}`
    ));
  }

  return { nodes, relationships };
}

function buildEcosystemInventoryNodes() {
  const file = path.join(protocolRoot, "registry", "ecosystem-inventory.json");
  if (!fs.existsSync(file)) return { nodes: [], relationships: [] };
  const catalog = JSON.parse(fs.readFileSync(file, "utf8"));
  const idFor = key => 'xananode.canonical:project/' + key;
  const trailId = 'xananode.canonical:trail/ecosystem-inventory';
  const nodes = catalog.entries.map(entry => ({
    id: idFor(entry.key), type: 'project', title: entry.title, importance: 4,
    subtype: 'ecosystem_component', summary: entry.body,
    body: entry.body + '\n\nImplementation status: ' + entry.status + '. Local availability: ' + entry.availability + '. Reviewed: ' + catalog.reviewed_at + '.',
    implementation_status: entry.status, local_availability: entry.availability,
    ecosystem_category: entry.category, workspace_path: entry.location,
    evidence_paths: entry.evidence, reviewed_at: catalog.reviewed_at,
    relationships: []
  }));
  nodes.push({id:trailId,type:'trail',title:'XanaNode ecosystem inventory',importance:5,
    summary:catalog.scope,body:'Read the component inventory in architectural order. Missing locally is not the same as unimplemented. Implementation source is not runtime certification. Private project content is excluded.',
    nodes:nodes.map(node=>node.id),relationships:[],reviewed_at:catalog.reviewed_at});
  const relationships = [];
  for (const entry of catalog.entries) {
    relationships.push({id:'xananode.canonical:rel/ecosystem-contains-'+entry.key,source:trailId,target:idFor(entry.key),type:'contains',summary:'The ecosystem inventory includes '+entry.title});
    for (const target of entry.uses) relationships.push({id:'xananode.canonical:rel/ecosystem-'+entry.key+'-uses-'+target,source:idFor(entry.key),target:idFor(target),type:'uses',summary:entry.title+' has a documented architectural dependency on '+target});
  }
  for(let i=1;i<catalog.entries.length;i++) relationships.push({id:'xananode.canonical:rel/ecosystem-order-'+i,source:idFor(catalog.entries[i-1].key),target:idFor(catalog.entries[i].key),type:'continues_to',summary:'Continue through the ecosystem inventory.'});
  relationships.push({id:'xananode.canonical:rel/ecosystem-start',source:trailId,target:idFor(catalog.entries[0].key),type:'starts_with',summary:'Start with the shared workspace.'});
  return {nodes,relationships};
}

function buildProtocolDigitalTwinNodes(options = {}) {
  const parts = [
    buildSoftwareStackNodes(options),
    buildFederationTargetNodes(),
    buildStackFederationNodes(),
    buildRegistryTypeNodes(),
    buildPropertyRegistryNodes(),
    buildProtocolMetadataRegistryNodes(),
    buildCanonicalFaqNodes(),
    buildProtocolRawFileNodes(),
    buildEcosystemInventoryNodes()
  ];
  const nodes = parts.flatMap((part) => part.nodes);
  const relationships = parts.flatMap((part) => part.relationships);
  const removedIds = new Set(
    nodes
      .filter((node) => {
        const artifactPath = String(node?.artifact_path || "");
        return artifactPath && String(node?.id || "").includes("protocol-artifact-") && !shouldElevateProtocolRawFileToNode(artifactPath);
      })
      .map((node) => node.id)
  );
  return {
    nodes: nodes.filter((node) => !removedIds.has(node.id)),
    relationships: relationships.filter((relationship) => !removedIds.has(relationship.source) && !removedIds.has(relationship.target))
  };
}

function writePackArtifacts(outDir, pack) {
  const artifactOptions = {
    splitArtifacts: pack.artifact_options?.splitArtifacts !== false,
    bundleJson: pack.artifact_options?.bundleJson !== false,
    bundleJsonl: pack.artifact_options?.bundleJsonl === true
  };
  cleanPackOutputDirectory(outDir);
  fs.mkdirSync(outDir, { recursive: true });
  if (artifactOptions.splitArtifacts) {
    fs.mkdirSync(path.join(outDir, "nodes"), { recursive: true });
  }
  const rawSnapshots = attachProtocolRawSnapshots(
    pack.nodes,
    outDir,
    pack.manifest.build_metadata?.generated_at || pack.manifest.pack?.built_at || new Date().toISOString()
  );
  const rawRepositoryFiles = copyProtocolRawRepositorySnapshot(outDir);
  const projectionAssets = copyProtocolProjectionAssets(outDir);
  const nodes = rawSnapshots.nodes;
  const sourceAssets = copySourcePackAssets(pack.source_roots || [], outDir, nodes);
  if (artifactOptions.splitArtifacts) {
    writeJson(path.join(outDir, "substrate.json"), pack.manifest);
    writeJson(path.join(outDir, "nodes.json"), { nodes });
    writeJson(path.join(outDir, "relationships.json"), { relationships: pack.relationships });

    for (const node of nodes) {
      writeJson(path.join(outDir, "nodes", safeNodeFileName(node)), node);
    }
  }

  const report = {
    id: pack.manifest.id,
    namespace: pack.manifest.namespace,
    sources: pack.manifest.pack?.source_manifests || [],
    nodes: nodes.length,
    relationships: pack.relationship_count,
    warnings: pack.warnings,
    duplicate_collapses: pack.duplicate_collapses || [],
    raw_sources: rawSnapshots.copied,
    raw_repository_files: rawRepositoryFiles,
    projection_assets: projectionAssets,
    source_assets: sourceAssets.copied,
    duplicate_assets: sourceAssets.duplicates,
    asset_conflicts: sourceAssets.conflicts,
    generated_at: pack.manifest.build_metadata?.generated_at || new Date().toISOString(),
    build_metadata: pack.manifest.build_metadata || {}
  };
  writeJson(path.join(outDir, "pack-report.json"), report);
  const bundle = {
    format: "xananode.substrate-bundle@0.1.0",
    generated_at: report.generated_at,
    manifest: pack.manifest,
    counts: {
      nodes: nodes.length,
      relationships: pack.relationship_count,
      warnings: pack.warnings.length,
      duplicate_collapses: (pack.duplicate_collapses || []).length
    },
    nodes,
    relationships: pack.relationships,
    warnings: pack.warnings,
    duplicate_collapses: pack.duplicate_collapses || [],
    pack_report: report
  };
  if (artifactOptions.bundleJson) {
    writeJson(path.join(outDir, "substrate-bundle.json"), bundle);
  }
  if (artifactOptions.bundleJsonl) {
    const lines = [
      JSON.stringify({
        record_type: "bundle_manifest",
        format: bundle.format,
        generated_at: bundle.generated_at,
        manifest: bundle.manifest,
        counts: bundle.counts
      }),
      ...bundle.nodes.map((node) => JSON.stringify({ record_type: "node", node })),
      ...bundle.relationships.map((relationship) => JSON.stringify({ record_type: "relationship", relationship })),
      JSON.stringify({
        record_type: "bundle_report",
        warnings: bundle.warnings,
        duplicate_collapses: bundle.duplicate_collapses,
        pack_report: bundle.pack_report
      })
    ];
    fs.writeFileSync(path.join(outDir, "substrate-bundle.jsonl"), `${lines.join("\n")}\n`);
  }
}

function cleanPackOutputDirectory(outDir) {
  if (!fs.existsSync(outDir)) return;
  for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    fs.rmSync(path.join(outDir, entry.name), { recursive: true, force: true });
  }
}

function isSuppressedProtocolArtifactNode(node) {
  const artifactPath = String(node?.artifact_path || "");
  return Boolean(
    artifactPath &&
    String(node?.id || "").includes("protocol-artifact-") &&
    !shouldElevateProtocolRawFileToNode(artifactPath)
  );
}

export function getBundledCanonicalPackRoot() {
  return bundledCanonicalPackRoot;
}

function applyCanonicalFragmentCorrections(nodes) {
  const file=path.join(protocolRoot,'registry','canonical-fragment-corrections.json');
  if(!fs.existsSync(file))return nodes;
  const fixes=new Map(JSON.parse(fs.readFileSync(file,'utf8')).corrections.map(f=>[f.id,f]));
  return nodes.map(node=>{
    const fix=fixes.get(node.id);
    if(!fix || node.version_id!==fix.previous_version_id || node.tumbler!==fix.tumbler)return node;
    return {...node,version_id:fix.version_id,legacy_version_id:node.version_id,metadata_correction:fix.reason};
  });
}

function applyRepositoryLinkRevision(nodes, relationships) {
  const file = path.join(registryRoot, "canonical-repository-link-revision.json");
  if (!fs.existsSync(file)) return nodes;
  const revision = readJson(file);
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const change of revision.changes) {
    const node = byId.get(change.node_id);
    if (!node) throw new Error(`Revision target missing: ${change.node_id}`);
    if (node[change.field] === change.before) node[change.field] = change.after;
    else if (node[change.field] !== change.after) throw new Error(`Revision conflicts with ${change.node_id}.${change.field}`);
  }
  const targets = [...new Set(revision.changes.map(change => change.node_id))];
  const body = revision.reason + "\n\nRecorded: " + revision.date + "\n\n" + revision.changes.map(change =>
    `- ${change.node_id} — ${change.field}: ${change.before} → ${change.after}`).join("\n");
  byId.set(revision.id, {id:revision.id, title:revision.title, type:"revision", subtype:"node_revision",
    importance:5, summary:revision.reason, body, revision_id:revision.date + "-repository-links",
    revised_at:revision.date, changes:revision.changes, relationships:[]});
  for (const target of targets) {
    const id = revision.id.replace(":revision/", ":rel/") + "-" + registrySlug(target);
    if (!relationships.some(rel => rel.id === id)) relationships.push({id, source:revision.id,
      target, type:"updates", summary:"Corrects the repository address after the organization move; preserves node identity."});
  }
  return [...byId.values()];
}

export function buildBundledCanonicalPack(options = {}) {
  const loaded = loadSubstratePack(options.root || bundledCanonicalPackRoot, {
    pack: { id: "xananode.canonical", mode: "mounted" }
  });
  const registryTypes = buildProtocolDigitalTwinNodes(options);
  const cleanedLoadedNodes = applyCanonicalFragmentCorrections(loaded.nodes)
    .map(cleanBundledRecord)
    .filter((node) => !isGeneratedCanonicalSyntheticRecord(node) && !isSuppressedExampleRecord(node));
  const preferredProtocolArtifactPaths = new Set(
    cleanedLoadedNodes
      .filter((node) => String(node?.id || "").includes("protocol-artifact-"))
      .filter((node) => {
        const type = String(node?.type || "");
        return type === "media" || type === "source";
      })
      .map((node) => String(node?.artifact_path || ""))
      .filter(Boolean)
  );
  const suppressedLoadedNodeIds = new Set(
    cleanedLoadedNodes
      .filter((node) => {
        if (isSuppressedProtocolArtifactNode(node)) return true;
        return (
          String(node?.type || "") === "schema" &&
          String(node?.id || "").includes("protocol-artifact-") &&
          preferredProtocolArtifactPaths.has(String(node?.artifact_path || ""))
        );
      })
      .map((node) => node.id)
  );
  const nodesById = new Map();
  const relationshipsById = new Map();
  for (const node of [
    ...cleanedLoadedNodes
      .filter((node) => !suppressedLoadedNodeIds.has(node.id)),
    ...registryTypes.nodes
  ]) {
    nodesById.set(node.id, mergeNodeRecord(nodesById.get(node.id), node));
  }
  for (const relationship of [
    ...loaded.relationships
      .map(cleanBundledRecord)
      .filter((relationship) => !isGeneratedCanonicalSyntheticRecord(relationship) && !isSuppressedExampleRecord(relationship))
      .filter((relationship) => !suppressedLoadedNodeIds.has(relationship.source) && !suppressedLoadedNodeIds.has(relationship.target)),
    ...registryTypes.relationships
  ]) {
    relationshipsById.set(relationship.id, relationship);
  }
  const collapsed = collapseDuplicateCanonicalNodes(
    [...nodesById.values()],
    [...relationshipsById.values()]
  );
  const nodes = applyRepositoryLinkRevision(collapsed.nodes, collapsed.relationships)
    .map(foldNodeContentIntoBody)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const relationships = collapsed.relationships
    .filter((relationship) => !staleSyntheticRelationshipIds.has(relationship.id))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const manifest = {
    ...loaded.manifest,
    ...(options.id ? { id: options.id } : {}),
    ...(options.name ? { name: options.name } : {}),
    ...(options.namespace ? { namespace: options.namespace } : {}),
    ...(options.version ? { version: options.version } : {}),
    ...(options.description ? { description: options.description } : {}),
    ...(options.repositoryUrl ? { repository: { type: "git", url: options.repositoryUrl, default_branch: options.defaultBranch || "main" } } : {}),
    build_metadata: coreBuildMetadata(options),
    pack: {
      ...(loaded.manifest?.pack || {}),
      built_by: "@xananode/core",
      built_at: buildTimestamp(options),
      build_metadata: coreBuildMetadata(options)
    }
  };
  const validation = validateSubstrateArtifacts({ manifest, protocolNodes: nodes, relationships }, options);
  const warnings = [...loaded.warnings, ...validation.warnings].filter((warning) => {
    const relationshipId = String(warning?.relationship || "");
    return !staleSyntheticRelationshipIds.has(relationshipId);
  });
  if (loaded.errors.length) warnings.push(...loaded.errors.map((error) => ({ kind: "pack_error", ...error })));

  return {
    manifest,
    nodes,
    relationships,
    warnings,
    artifact_options: {
      splitArtifacts: options.splitArtifacts !== false,
      bundleJson: options.bundleJson !== false,
      bundleJsonl: options.bundleJsonl === true
    },
    duplicate_collapses: collapsed.duplicates,
    validation,
    source_count: 1,
    node_count: nodes.length,
    relationship_count: relationships.length
  };
}

function packManifestFromSubstrates(substrates, options = {}) {
  const namespace = options.namespace || "xananode.canonical";
  const version = options.version || "0.1.0";
  const name = options.name || "XanaNode Canonical Substrate";
  const sourceManifests = substrates.map((substrate) => ({
    id: substrate.manifest?.id || substrate.namespace || "unknown",
    name: substrate.manifest?.name || substrate.namespace || "Unknown substrate",
    namespace: substrate.namespace,
    version: substrate.manifest?.version || "",
    repository: substrate.manifest?.repository || undefined
  }));

  return {
    id: options.id || "xananode.canonical",
    name,
    version,
    namespace,
    description: options.description || "A Core-built XanaNode canonical substrate assembled from available canonical source substrates and federated stack-layer substrate sources.",
    schema_version: options.schemaVersion || substrates[0]?.manifest?.schema_version || "xananode-core@0.5.0",
    repository: {
      type: "git",
      url: options.repositoryUrl || "local",
      default_branch: options.defaultBranch || "main"
    },
    build_metadata: coreBuildMetadata(options),
    pack: {
      mode: "mounted",
      built_by: "@xananode/core",
      built_at: buildTimestamp(options),
      build_metadata: coreBuildMetadata(options),
      source_manifests: sourceManifests
    }
  };
}

export async function buildCanonicalPack(sourceRoots = [], options = {}) {
  const roots = asArray(sourceRoots).map((root) => path.resolve(root));
  if (!roots.length || options.bundled === true) {
    return buildBundledCanonicalPack(options);
  }
  const substrates = [];
  const warnings = [];

  for (const root of roots) {
    if (!fs.existsSync(root)) {
      warnings.push({ kind: "missing_source_root", root });
      continue;
    }
    const substrate = await buildSubstrate(root, {
      includeDrafts: options.includeDrafts === true,
      suggestions: options.suggestionMode === "apply" || options.suggestions === true,
      suggestionMode: options.suggestionMode || "review",
      namespace: options.sourceNamespace
    });
    substrates.push(filterSubstrateForSharing(substrate, options));
  }

  const nodesById = new Map();
  const relationshipsById = new Map();

  for (const substrate of substrates) {
    for (const node of substrate.protocolNodes || []) {
      if (!nodesById.has(node.id)) nodesById.set(node.id, node);
    }
    for (const relationship of substrate.relationships || []) {
      if (!relationshipsById.has(relationship.id)) relationshipsById.set(relationship.id, relationship);
    }
  }

  const nodes = [...nodesById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const relationships = [...relationshipsById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const manifest = packManifestFromSubstrates(substrates, options);

  return {
    manifest,
    nodes,
    relationships,
    warnings,
    artifact_options: {
      splitArtifacts: options.splitArtifacts !== false,
      bundleJson: options.bundleJson !== false,
      bundleJsonl: options.bundleJsonl === true
    },
    source_roots: roots,
    source_count: substrates.length,
    node_count: nodes.length,
    relationship_count: relationships.length
  };
}

export async function writeCanonicalPack(sourceRoots = [], outDir, options = {}) {
  if (!outDir) throw new Error("writeCanonicalPack requires an output directory.");
  const pack = await buildCanonicalPack(sourceRoots, options);

  writePackArtifacts(outDir, pack);

  return pack;
}
