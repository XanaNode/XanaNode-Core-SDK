# XNP-0013: Query And Traversal

## Status

Draft

## Summary

Define a canonical query and traversal contract for XanaNode so compatible tools can ask the same graph questions and receive the same structured answers.

## Motivation

XanaNode already says relationships are first-class and queryable.

That promise is only partly written down today.

Core, Workspace, Studio, Hugo, Mobile, and future tools all need to ask graph questions such as:

- what nodes are one or two hops away from this node
- what typed relationships connect these two nodes
- what paths exist between these concepts
- what evidence supports or contradicts this claim
- what fragments, sources, and people sit upstream of this statement

Right now, those questions are mostly handled inside implementation logic.

That is useful, but it is not enough for a protocol.

If XanaNode is meant to be renderer-independent and language-neutral, then graph questioning itself needs a stable contract rather than a pile of private helper behavior.

## Proposal

XanaNode should define a canonical query and traversal layer that sits above raw node/relationship storage and below any specific projection or application UX.

This layer should describe:

- input shapes for common graph questions
- traversal semantics
- filtering semantics
- stable JSON result shapes
- path scoring and explanation surfaces

The contract should be callable through:

- `xananode-core`
- `xananode-workspace`
- direct library implementations
- future alternate implementations in other languages

## Goals

1. Let different XanaNode-compatible tools ask the same graph question in the same way.
2. Keep traversal behavior consistent across projections.
3. Make neighborhood, path, and evidence lookups machine-readable and protocol-level.
4. Support both human-facing projections and non-visual callers such as CLIs, agents, and automation pipelines.
5. Preserve provenance and typed-relationship meaning in query output.

## Non-goals

1. This proposal does not attempt to replace RDF query ecosystems wholesale.
2. This proposal does not require a text-based query language as the only interface.
3. This proposal does not define ranking for every future graph-analysis task.
4. This proposal does not collapse disagreement into a single truth result.

## Minimum query families

The protocol should define at least these query families.

### 1. Node lookup

Resolve a node by:

- protocol id
- local id inside a substrate
- tumbler or fragment address
- title/alias search where supported

### 2. Neighborhood traversal

Return the visible neighborhood of a node with controls for:

- hop depth
- relationship direction
- allowed relationship types
- allowed node types
- mounted versus local versus merged state
- whether indirect trail membership should be included

### 3. Path search

Return one or more paths between two nodes with controls for:

- maximum depth
- allowed relationship types
- whether reverse traversal is permitted
- whether path scoring is shortest, strongest, or semantically preferred
- whether branching trail order should be considered

### 4. Evidence and provenance trace

Return upstream and downstream support structure such as:

- sources
- fragments
- claims
- contradictions
- authorship links
- revision links
- transclusion links

### 5. Trail expansion

Return the ordered structure of a trail node, including:

- primary ordered sequence
- branch points
- nested trail references
- playback-safe next/previous navigation data

## Canonical JSON response shape

The exact final schema can evolve, but responses should converge on a structure shaped like:

```json
{
  "query_kind": "path",
  "substrates": [
    "xananode.canonical",
    "example.researcher_a"
  ],
  "nodes": [],
  "relationships": [],
  "paths": [],
  "explanations": [],
  "warnings": [],
  "meta": {
    "implementation": "xananode-core",
    "version": "0.1.0"
  }
}
```

The important part is not this exact field list.

The important part is that:

- nodes remain identifiable
- relationships remain typed
- direction remains explicit
- paths remain reconstructible
- warnings remain machine-readable

## Traversal semantics

Traversal should treat relationships as directed canonical statements.

That means:

- the stored relationship type is canonical
- inverse wording is a display/query convenience, not a second independent fact unless explicitly authored
- a caller may traverse outgoing, incoming, or both
- result payloads should preserve which orientation was traversed

Example:

- canonical relationship: `mother_of`
- reverse traversal may expose `child_of` as a readable inverse label
- the protocol should not require storing both unless an implementation intentionally does so

## Path quality and explanation

XanaNode should not stop at "a path exists."

Path results should be explainable.

A path response should be able to say:

- which relationships were used
- whether the path followed canonical or reverse direction
- whether the route crossed substrates
- whether the path passed through trail order, evidence, or transclusion edges
- why a path ranked ahead of another

This matters because XanaNode is trying to preserve semantic routes, not merely graph connectivity.

## Search and fuzzy lookup

User-facing tools may support natural-language or fuzzy text search.

The protocol-level contract should separate:

- lookup behavior
- traversal behavior

In other words:

- search may find likely starting nodes
- traversal should then operate on stable node identities

This keeps the protocol grounded in graph structure rather than UI-specific prompt interpretation.

## Federation behavior

Queries should be able to span:

- one substrate
- a local workspace plus mounted substrates
- a merged working graph

Results should preserve substrate identity rather than flattening it away.

At minimum, query output should expose:

- which substrate a node belongs to
- whether a node is local, mounted, merged, or external
- whether a path crossed a substrate boundary

## Compatibility with standards

This proposal should remain friendly to RDF, JSON-LD, and other graph-aligned ecosystems.

XanaNode does not need to become "just another RDF wrapper," but it should remain mappable.

That means the query contract should favor:

- explicit graph entities
- typed edges
- stable node identifiers
- direction-preserving output

## Transition path

1. Define the minimal JSON request and response schemas.
2. Implement the contract in `xananode-core`.
3. Make Workspace, Studio, Hugo, and Mobile consume that shared query surface.
4. Reduce duplicated projection-specific traversal logic.
5. Add richer path scoring and semantic-route-health style analytics later.

## Why this matters

Without a canonical query/traversal contract, XanaNode risks becoming:

- one good schema set
- several helpful tools
- and many slightly different ideas of what it means to "walk the graph"

With this proposal, a trail lookup in Studio, a path explorer in Hugo, an intake review in Workspace, and a future AI agent all gain the chance to ask the same underlying question and receive the same structural answer.

That is the protocol boundary we actually need.


## Reference implementation status — December 2026

Core now exposes querySubstrate/executeSubstrateQuery and a query CLI, with lookup, neighborhood, path, provenance and trail handlers. This proposal remains Draft: implemented handlers do not imply that every control or federation guarantee proposed here is complete. See [the implementation review](../specs/implementation-status-2026-12.md), especially questions 5 and 9, for verified limits.
