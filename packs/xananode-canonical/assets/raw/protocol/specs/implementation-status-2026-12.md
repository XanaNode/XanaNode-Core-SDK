# XanaNode implementation review — 9 December 2026

This is a non-normative, evidence-based review of the local XanaNode-Master checkout. It answers the ten questions in the developer review supplied on 9 December. It does not change the protocol, promote draft proposals, or certify a release. Implemented means executable behavior exists, not that every application supports it. Experimental means useful behavior exists but its contract or coverage is incomplete. Unverified is deliberately different from Planned or Not intended.

## Findings at a glance

XanaNode already has a renderer-independent Core, portable substrate loaders/exporters, typed traversal, fragment/version validation, review-oriented intake, and a working creative-authoring application. It is more than a static graph export. Its principal gaps are specification completeness, extension round-trip guarantees, unified composition/query semantics, and reproducible stack assembly in this checkout.

The local canonical bundle is dated **2026-07-06**, not December. Its pack report records 1,119 nodes and 2,652 relationships. The Protocol substrate-source is also dated 6 July. A generated canonical exists; it is not automatically current just because it is called living.

## 1. What changed since the June export?

**Implemented capabilities now visible:**

- Core query APIs and CLI for node lookup, neighborhoods, connective paths, provenance, and trails (`src/query.js`, `test/query.test.js`).
- Mounted/imported/merged pack loading, namespace ingress mappings, intake analysis, JSON/JSONL bundles, and TiddlyWiki import/export (`src/packs.js`, `src/intake.js`, `src/tiddlywiki.js`).
- Repository-to-substrate generators and canonical assembly, including source snapshots and build metadata.
- Scribe's manuscript assemblies, immutable prior prose/revision records, chapter planning/order/inclusion, story-world records, connections and writing UI (`writing.mjs`, `public/writer*.mjs`).
- Android local substrate authoring and transport implementation, documented in Mobile and backed by Android source; device execution was not verified in this audit.

These are present-state findings, not a proven dated changelog. The exact June export and usable repository history were not available for a reliable June-to-December diff. Do not claim every item was introduced after June.

## 2. Is the canonical dynamically maintained?

**Implemented generation; currently blocked full-stack regeneration; manual invocation/publication.**

`tools/build-substrate-source.mjs` exists in Protocol/Core/Studio/Mobile/Hugo. Root `scripts/assemble-substrate-repos.mjs` orchestrates layer sources, canonical output, bundle JSON/JSONL, archive creation and fixture refresh. `scripts/run-stack.mjs` exposes sync/validate/build phases. This is an actual generation pipeline, not just manually written prose.

However, the assembly module statically imports Workspace archive/build tooling, and the live `XanaNode-Workspace` sibling is absent. `XanaNode-Website` is also absent from this checkout. Canonical-pack tests fail on the missing `XanaNode-Core-SDK/vendor/xananode-protocol/schemas` path. The generators still contain curated narrative/stack records; generation does not automatically verify every claim in those records. No continuously running updater was established.

Change canonical source documents and generators first. Do not hand-edit generated node/bundle copies to pretend the pipeline ran. This review is under Protocol `specs/`, which the Protocol source generator includes on its next successful refresh. Existing bundles remain historical until rebuilt.

## 3. How many functioning applications exist?

There are **six substantial implementation surfaces present**, but that is not a claim of six freshly verified running applications:

| Surface | Evidence and status |
| --- | --- |
| Core CLI/library/viewer | Implemented; CLI and query tests pass. Two canonical packaging tests fail from missing vendor input. |
| Scribe | Implemented; server, continuous writer, planning and story-reference code present; 19 tests passed. Prior sessions exercised real manuscript saves. No fresh interactive browser smoke test in this audit. |
| Studio | Electron/React source and build scripts present. Workspace dependency missing; end-to-end execution unverified. |
| Mobile | Android source, local save/import/export implementation and verification bridge present. Device/build execution unverified. |
| Hugo | Theme, Core preparation and viewer-sync tooling present. Site build not executed in this audit. |
| Augment | Intake/extraction service, desktop and web entry points present. Build/service not executed in this audit. |

Workspace is a required but absent sibling, not evidence of an unimplemented product. Website is absent too. Reader contains a server file but no complete documented standalone package here; do not double-count it as a verified separate application. DeepSeek contains Python substrate inspection/unpacking/RAG experiments; treat it as experimental tooling. Importers and graph views are capabilities within these surfaces, not automatically additional products.

## 4. Where is the protocol/SDK boundary?

**Independent implementations are intended and supported by the artifact specifications; full behavioral parity is not yet completely specified.**

Protocol owns JSON shapes, identity/addressing, relationships, provenance, registries, extension/governance rules and compatibility descriptions. Core is a Node reference implementation: parsers, validators, normalization, derived fragments/edges, intake, traversal and exports. Applications own storage/UI workflows and editorial decisions. No SDK dependency is imposed by `specs/implementation-compatibility.md`.

An independent developer can implement a declared subset using the schemas/specs. It would be too strong to promise complete parity without consulting reference code: XNP-0013 is Draft, XNP-0002 is Accepted but still contains implementation open questions, and conformance coverage is not an exhaustive language-neutral suite. Mobile is an example of separately implemented runtime behavior, not proof of universal parity.

## 5. Can substrates be mounted and traversed together?

**Implemented primitives; experimental/incomplete unified contract.**

`loadSubstratePack` and `resolveSubstratePacks` load independently namespaced nodes/relationships and preserve composition metadata. Existing tests cover mounted input and namespace mapping. A direct probe confirmed that `executeSubstrateQuery` finds a path between nodes in two namespaces when both are supplied in one graph.

Limits: `buildSubstrate` loads its local authored records; it does not itself invoke `resolveSubstratePacks`. `querySubstrate(directory)` does not establish automatic traversal of every declared mount. Callers must compose the graph through the appropriate layer. Query response `substrates` currently lists the manifest namespace only, even for a demonstrated cross-namespace path. Mounting is not identity reconciliation, and cross-substrate references do not authorize automatic merging. Network discovery/trust and universal mounted-state filtering should not be represented as complete.

## 6. How mature are schema extensions?

**Protocol-defined; partially implemented/experimental runtime support.**

`governance/schema-extension-rules.md` permits namespaced, versioned custom node/relationship types and requires opaque preservation. The manifest accepts extension references. Core warns about unknown types rather than simply rejecting them, and supports custom metadata. Validation accepts a caller-supplied schema directory.

This is not yet a demonstrated plugin registration system that resolves manifest extension references, loads arbitrary validation rules, negotiates versions and teaches every UI how to edit new types. Core's inspected validator uses known registry/schema files; automatic extension discovery and later schema activation were not found in that path. Do not confuse adding a Scribe role/subtype with registering an entirely new validated primary type.

## 7. Can unfamiliar data survive and later be reinterpreted?

**Partial preservation implemented; full guarantee not met.**

A direct probe of `nodeToProtocolRecord` preserved an unfamiliar nested node field. The same probe of `normalizeRelationship` dropped an unfamiliar relationship field, because that function reconstructs a fixed field set. Thus unknown-type acceptance is not sufficient for lossless extension round trips.

The governance requirement to preserve unknown extensions is stronger than current behavior. Track this as a conformance gap. Later reinterpretation can be performed by callers after obtaining a schema, but an automatic schema-reinterpretation lifecycle was not demonstrated. Required follow-up: round-trip tests for custom node, relationship and manifest data across JSON, Markdown, bundles, mounts and application saves, followed by narrowly scoped normalization fixes.

## 8. Live substrate or publication snapshot?

**Mutable authoring is implemented; exports are transport/publication snapshots.**

Scribe saves new prose and revision nodes, then updates the current chapter's ordered assembly. Earlier passages remain available. Chapters can be excluded/reincluded without losing prose. Relationships can be edited in the local substrate without regenerating an export. Core derives artifacts from authored files; a bundle is an exported representation, not the only storage model.

Do not equate local mutation with collaborative real-time sync, distributed transactions, or automatic updating of previously downloaded bundles. Those were not established here. An immutable revision and a mutable current-assembly pointer are compatible parts of the same authoring system.

## 9. Query and traversal surface?

**Implemented API/CLI; experimental protocol contract (XNP-0013 Draft).**

Core exports `loadQueryableSubstrate`, `executeSubstrateQuery` and `querySubstrate`; package subpath `@xananode/core/query` and CLI `query` expose it. Scribe exposes `/api/query`. Current families include node lookup, neighborhood, path, provenance and trail. Paths include relationship identity/type and reverse traversal information; depth/path limits and relationship filters exist. Returned explanations do not establish semantic truth or evidence quality.

Do not promise all proposal controls are implemented uniformly. Neighborhood direction/mount-state controls, full namespace reporting, ranking policy, authoritative dependency semantics and recursive trail behavior need conformance tests. A path over an assembled graph is not a federated search service that discovers remote substrates. Existing query tests verify neighborhood/path output, bundle trail loading and CLI envelopes.

## 10. What has been underestimated?

- Protocol, storage, SDK and projection are distinct layers. One UI's limits are not the protocol's limits.
- A book is an assembly over records, not a separate text copy that must replace its planning graph.
- Relationships, disagreement, sources and revisions can remain addressable across projections.
- Independent identities and reviewed reconciliation matter as much as drawing connected nodes.
- The ecosystem already has code for much of this; the next problem is reproducible integration and trustworthy contracts, not inventing every capability from scratch.

The opposite overstatement also needs avoiding: architecture that permits a workflow is not evidence that all clients implement it.

## Creative-authoring implications

The supplied review contains only placeholders in Priority 2, so there are no additional explicit questions to answer there. Scribe supplies a concrete case:

- manuscript/chapter trails order prose records;
- prior revisions preserve discarded text;
- planning changes order and inclusion without discarding the underlying chapter;
- people, places, groups, events and ideas connect through story records;
- manuscript, notebook and connection maps provide different views.

Generic authoring should use stable identities, not names as keys. A mention is not proof of attendance. Group membership does not mean every member attended every event. Story chronology and chapter order differ. A character's aliases do not justify globally binding pronouns. Transcluding a versioned fragment is different from copying mutable text. Applications should preserve these distinctions while keeping ordinary writing simple.

Possible applications include screenwriting, oral history, research editions and educational source collections. These are enabled directions, not a claim of shipped applications.

## Verification and next steps

Executed on 2026-12-09:

- Core: `node --test test/query.test.js test/basic.test.js test/cli.test.js`: **50/52 passed**. Both failures require the missing vendored Protocol schema directory during canonical-pack generation.
- Scribe: `node --test test/writer-document.test.mjs test/writer-reload.test.mjs test/writing.test.mjs`: **19/19 passed**.
- Direct probes: unknown node metadata retained; unknown relationship metadata dropped; one cross-namespace path returned, while response substrate list named only the root namespace.
- Protocol validator launch via its existing virtual environment failed because the configured Python 3.13 executable is missing. This is not a protocol-validation failure result.
- Full stack sync/build and canonical archive regeneration were not run: required live siblings/vendor inputs are missing. The installed canonical remains the July snapshot.

Next work, in dependency order:

1. Restore/locate Workspace and Website and repair live vendor links; repair the Protocol Python environment. Do not silently reconstruct missing repositories from stale generated assets.
2. Close unknown relationship-field preservation gaps with round-trip tests.
3. Specify and test query composition, namespace reporting, direction/filter semantics and draft request/response schemas. Keep XNP-0013 Draft until the contract is actually stabilized.
4. Rebuild layer sources, canonical, bundles and bundled Core fixture; retain build provenance and rerun checks before publishing.
5. Add application smoke tests and a verified inventory rather than counting repository folders as functioning products.

No public publication, manuscript edits, or protocol-version promotion was performed by this review.
