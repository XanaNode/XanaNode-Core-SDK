# Authoring preservation reference contract — December 2026

Status: experimental reference implementation, not a declaration of ecosystem-wide conformance.

## Contracts

Publication export produces a reading projection (for example manuscript text). It is allowed to omit source relationships and history. Source interchange preserves the authoring records needed to resume work. Scribe's source download includes saved files only; browser drafts must be saved or downloaded separately.

A mutable chapter/assembly has a stable identity. A new prose revision has a new identity and derived_from/supersedes links. An inherited relationship assertion on a new revision receives a new relationship ID with revision_of pointing to its predecessor; the original assertion is unchanged. Moving or importing records does not allocate new identities.

Unknown node and relationship fields must survive compatible interchange. Core relationship normalization and embedded graph relationship projection preserve extensions while normalizing understood fields. The node schema permits these embedded relationship extensions; Core's bundled fallback schema is synchronized with Protocol. Acceptance inherits source metadata and relationship extensions, but records the proposal as the source of the new wording.

## Protected records

The Core `assertRecordWrite` contract rejects changes or deletion of sealed records, prose records, revision-role records, editorial records, proposals and decisions. Identical writes are permitted. Core JSON/Markdown writers and Scribe generic save/relationship/removal paths use this protection. Scribe creates new prose rather than mutating an existing passage.

New Scribe preserved records carry `preservation`: contract identifier, immutable flag and SHA-256 digest. The digest uses recursive JSON key sorting, array order preserved, and excludes the preservation envelope and the internal file-path field. Reading Scribe source or importing/exporting a native source archive verifies the digest. This detects accidental modification, not a malicious actor who can rewrite both the record and its digest. Legacy records remain protected by role but have no retroactive integrity proof.

Raw filesystem editing remains possible. Other applications using direct filesystem writes must adopt this contract before claiming protected-write conformance. This milestone does not claim Android, Studio, or every existing tool has been verified. No multi-process transactional locking or cryptographic identity authentication is supplied.

## Contributions, proposals and decisions

`contribution` contains an agent `{id, kind: human|ai|unknown}`, activity and recorded_at. Additional agent fields, such as model, are retained. Clients may provide an actor for a writing revision. If no identity is supplied, Scribe records `unknown`, not a fabricated human author.

Proposals are sealed concept records with content_role `proposal`, source_passage, proposed body and contribution. Decisions are separate sealed revision records containing proposal, accepted/rejected outcome, reviewer contribution and reason. The current reference API requires a human reviewer and one decision per proposal. Acceptance does not change proposal authorship; it creates prose with the proposal contribution and a review_decision link. Rejection retains the complete proposed wording. More elaborate multi-review or superseding-decision policies are not implemented.

Scribe endpoints:
- POST /api/writing/propose: token, sourceId, body, actor, optional title.
- POST /api/writing/decide: token, proposalId, outcome, reviewer, optional reason; acceptance also requires chapterId and passageIndex.
- GET /api/source-export: saved source archive.

Acceptance checks that the selected chapter occurrence still refers to the reviewed source. Changed source and repeat decisions fail before writing. APIs are implemented; a dedicated proposal-review GUI is not part of this milestone.

## Native source interchange profile

Core exportSourceArchive/importSourceArchive use the existing gzip JSON `.substrate` envelope. This authoring profile includes substrate.json, nodes/, relationships.json when present, and assets/ when present. It is not a backup of arbitrary repository files or browser localStorage. Symlinks are not followed. Import requires a fresh destination, validates record integrity and paths before creating files, and never replaces an existing workspace. External references retain their identifiers; an independent reader reports missing targets explicitly rather than inventing a mapping.

## Repeatable reference test

From XanaNode-Master run `npm run test:authoring`.

The synthetic fixture exercises human source prose, an identified editorial revision, two AI alternatives, acceptance and rejection by a human, chapter reordering, history preservation, unknown nested metadata, and an unresolved cross-substrate citation. It checks Core guarded writes and tamper detection, exports, imports into a fresh workspace, and invokes a separate standard-library-only reader. That reader imports neither Core nor Scribe. It reconstructs the manuscript and decisions, verifies record digests, and independently lists unresolved targets. Semantic comparison includes all node fields, not serialization order.

Results: `conformance/results/authoring-round-trip.json`. The report records limitations and the location of disposable test workspaces. No Table 8 manuscript files are read or modified by the test.

Additional tests cover real Scribe HTTP mutation routes, extension normalization, archive path rejection and asset bytes. This is a reference check, not yet evidence of cross-language runtime conformance or an exhaustive security audit.

Graph projections and third-party formats are not claimed to implement this native authoring-source profile. Full source interchange, rather than a normalized graph projection, is the tested resume-work contract.
