import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildSubstrate, executeSubstrateQuery, querySubstrate, writeSubstrateArtifacts } from "../src/index.js";

const cliPath = path.resolve("bin", "xananode.js");

function runCli(args, cwd = process.cwd()) {
  const stdout = execFileSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: "utf8"
  });
  return JSON.parse(stdout);
}

test("core query API returns typed neighborhood results from an authored substrate", async () => {
  const substrate = await buildSubstrate(path.resolve("templates/basic"));
  const result = executeSubstrateQuery(substrate, {
    kind: "neighborhood",
    node: "Start Here",
    max_depth: 2
  });

  assert.equal(result.query_kind, "neighborhood");
  assert.equal(result.focus?.title, "Start Here");
  assert.ok(result.nodes.length >= 2);
  assert.ok(result.relationships.some((relationship) => relationship.type === "starts_with"));
});

test("core query API returns connective paths and stories", async () => {
  const substrate = await buildSubstrate(path.resolve("templates/basic"));
  const result = executeSubstrateQuery(substrate, {
    kind: "path",
    from: "Start Here",
    to: "Dry tinder and kindling make ignition possible.",
    max_depth: 4
  });

  assert.equal(result.query_kind, "path");
  assert.ok(result.paths.length >= 1);
  assert.match(result.paths[0].story, /Start Here/i);
});

test("core query loader can query a substrate-bundle.json export", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xananode-query-bundle-"));
  const outDir = path.join(root, "dist");
  try {
    await writeSubstrateArtifacts(path.resolve("templates/basic"), outDir, { bundleJson: true });
    const result = await querySubstrate(path.join(outDir, "substrate-bundle.json"), {
      kind: "trail",
      node: "Start Here"
    });

    assert.equal(result.query_kind, "trail");
    assert.equal(result.trail?.title, "Start Here");
    assert.ok(result.trail?.sequence?.length >= 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("core cli query emits machine-readable JSON envelopes", () => {
  const result = runCli([
    "query",
    path.resolve("templates/basic"),
    "--kind", "node_lookup",
    "--node", "Start Here",
    "--json"
  ]);

  assert.equal(result.ok, true);
  assert.equal(result.command, "query");
  assert.equal(result.data.focus.title, "Start Here");
});
