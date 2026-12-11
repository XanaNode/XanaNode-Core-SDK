import { Command } from "commander";
import path from "node:path";
import { initSubstrate } from "./init.js";
import { buildSubstrate, writeSubstrateArtifacts } from "./build.js";
import { writeCanonicalPack } from "./canonical-pack.js";
import { querySubstrate } from "./query.js";
import { importTiddlyWikiArtifacts, writeTiddlyWikiArtifacts } from "./tiddlywiki.js";

const CORE_CLI_VERSION = "0.1.0";

function printValidation(validation) {
  if (validation.valid) {
    console.log("[ok] Substrate is valid");
  } else {
    console.log("[error] Substrate has validation errors");
    console.log(JSON.stringify(validation.errors, null, 2));
  }
  if (validation.warnings.length) {
    console.log(`\nWarnings (${validation.warnings.length}):`);
    for (const warning of validation.warnings) console.log(`- ${warning.kind}: ${JSON.stringify(warning)}`);
  }
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function commandEnvelope(command, data, extras = {}) {
  return {
    ok: true,
    tool: "xananode-core",
    version: CORE_CLI_VERSION,
    command,
    ...extras,
    data
  };
}

function validationSummary(validation) {
  return {
    valid: Boolean(validation?.valid),
    warnings: validation?.warnings || [],
    errors: validation?.errors || []
  };
}

function artifactSummary(substrate, outDir) {
  return {
    substrate_root: null,
    output_dir: outDir,
    manifest: substrate.manifest,
    counts: {
      nodes: substrate.protocolNodes.length,
      relationships: substrate.relationships.length,
      fragments: substrate.fragments.length,
      suggestions: substrate.suggestions.length,
      applied_suggestions: substrate.applied_suggestions?.length || 0
    },
    validation: validationSummary(substrate.validation)
  };
}

function packSummary(pack, outDir, sourceCount, usedBundledCanonicalPack = false) {
  return {
    output_dir: outDir,
    manifest: pack.manifest,
    counts: {
      sources: pack.source_count,
      nodes: pack.node_count,
      relationships: pack.relationship_count,
      warnings: pack.warnings.length
    },
    source_count: sourceCount,
    bundled_canonical_pack: usedBundledCanonicalPack,
    warnings: pack.warnings
  };
}

export async function runCli(argv = process.argv) {
  const program = new Command();
  program
    .name("xananode-core")
    .description("Core XanaNode SDK CLI")
    .version(CORE_CLI_VERSION);

  program.command("init")
    .argument("[dir]", "directory to create", ".")
    .option("--name <name>", "substrate name", "New XanaNode Substrate")
    .option("--namespace <namespace>", "substrate namespace")
    .option("--author <author>", "default author")
    .option("--repository-url <url>", "Git repository URL recorded in substrate.json", "local")
    .option("--default-branch <branch>", "default Git branch recorded in substrate.json", "main")
    .option("--json", "print machine-readable JSON")
    .description("create a minimal XanaNode substrate")
    .action((dir, options) => {
      const result = initSubstrate(path.resolve(dir), options);
      if (options.json) {
        return printJson(commandEnvelope("init", {
          target_dir: result.targetDir,
          name: result.name,
          namespace: result.namespace
        }));
      }
      console.log(`Created ${result.name} at ${result.targetDir}`);
      console.log(`Namespace: ${result.namespace}`);
    });

  program.command("validate")
    .argument("[dir]", "substrate directory", ".")
    .option("--include-drafts", "include draft nodes", false)
    .option("--json", "print machine-readable JSON")
    .description("validate a substrate without writing build artifacts")
    .action(async (dir, options) => {
      const substrateRoot = path.resolve(dir);
      const substrate = await buildSubstrate(substrateRoot, { includeDrafts: options.includeDrafts });
      if (options.json) {
        printJson(commandEnvelope("validate", {
          substrate_root: substrateRoot,
          manifest: substrate.manifest,
          validation: validationSummary(substrate.validation)
        }));
      } else {
        printValidation(substrate.validation);
      }
      process.exitCode = substrate.validation.valid ? 0 : 1;
    });

  program.command("build")
    .argument("[dir]", "substrate directory", ".")
    .requiredOption("--out <dir>", "artifact output directory")
    .option("--include-drafts", "include draft nodes", false)
    .option("--include-private", "include nodes marked private by sharing policy", false)
    .option("--no-suggestions", "skip suggestion generation")
    .option("--suggestions-mode <mode>", "review or apply", "review")
    .option("--no-split-artifacts", "skip substrate.json, relationships.json, and nodes/*.json")
    .option("--no-bundle-json", "skip substrate-bundle.json")
    .option("--bundle-jsonl", "also write substrate-bundle.jsonl", false)
    .option("--json", "print machine-readable JSON")
    .description("build protocol artifacts from a substrate")
    .action(async (dir, options) => {
      const substrateRoot = path.resolve(dir);
      const outputDir = path.resolve(options.out);
      const substrate = await writeSubstrateArtifacts(substrateRoot, outputDir, {
        includeDrafts: options.includeDrafts,
        includePrivate: options.includePrivate,
        suggestions: options.suggestions,
        suggestionMode: options.suggestionsMode,
        splitArtifacts: options.splitArtifacts,
        bundleJson: options.bundleJson,
        bundleJsonl: options.bundleJsonl
      });
      if (options.json) {
        const summary = artifactSummary(substrate, outputDir);
        summary.substrate_root = substrateRoot;
        return printJson(commandEnvelope("build", summary));
      }
      printValidation(substrate.validation);
      console.log(`\nWrote artifacts to ${outputDir}`);
      console.log(`Nodes: ${substrate.protocolNodes.length}`);
      console.log(`Relationships: ${substrate.relationships.length}`);
      console.log(`Fragments: ${substrate.fragments.length}`);
      console.log(`Suggestions: ${substrate.suggestions.length}`);
      console.log(`Applied suggestions: ${substrate.applied_suggestions?.length || 0}`);
    });

  program.command("build-pack")
    .alias("bundle")
    .argument("[sources...]", "substrate source directories")
    .requiredOption("--out <dir>", "pack output directory")
    .option("--id <id>", "pack id", "xananode.canonical")
    .option("--name <name>", "pack name", "XanaNode Canonical Pack")
    .option("--namespace <namespace>", "pack namespace", "xananode.canonical")
    .option("--version <version>", "pack version", "0.1.0")
    .option("--description <description>", "pack description")
    .option("--repository-url <url>", "repository URL recorded in substrate.json", "local")
    .option("--default-branch <branch>", "default Git branch recorded in substrate.json", "main")
    .option("--include-drafts", "include draft nodes", false)
    .option("--include-private", "include nodes marked private by sharing policy", false)
    .option("--suggestions-mode <mode>", "review or apply", "review")
    .option("--no-split-artifacts", "skip substrate.json, nodes.json, relationships.json, and nodes/*.json")
    .option("--no-bundle-json", "skip substrate-bundle.json")
    .option("--bundle-jsonl", "also write substrate-bundle.jsonl", false)
    .option("--json", "print machine-readable JSON")
    .description("build a portable substrate bundle from one or more authored substrates")
    .action(async (sources, options) => {
      const roots = sources.length ? sources : [];
      const outputDir = path.resolve(options.out);
      const pack = await writeCanonicalPack(roots.map((source) => path.resolve(source)), outputDir, {
        id: options.id,
        name: options.name,
        namespace: options.namespace,
        version: options.version,
        description: options.description,
        repositoryUrl: options.repositoryUrl,
        defaultBranch: options.defaultBranch,
        includeDrafts: options.includeDrafts,
        includePrivate: options.includePrivate,
        suggestionMode: options.suggestionsMode,
        splitArtifacts: options.splitArtifacts,
        bundleJson: options.bundleJson,
        bundleJsonl: options.bundleJsonl
      });
      if (options.json) {
        return printJson(commandEnvelope("bundle", packSummary(
          pack,
          outputDir,
          roots.length,
          !sources.length
        )));
      }
      console.log(`Wrote pack to ${outputDir}`);
      console.log(`Sources: ${pack.source_count}${sources.length ? "" : " (bundled canonical pack)"}`);
      console.log(`Nodes: ${pack.node_count}`);
      console.log(`Relationships: ${pack.relationship_count}`);
      if (pack.warnings.length) console.log(`Warnings: ${pack.warnings.length}`);
    });

  program.command("inspect")
    .argument("[dir]", "substrate directory", ".")
    .option("--json", "print machine-readable JSON")
    .description("print a compact substrate summary")
    .action(async (dir, options) => {
      const substrateRoot = path.resolve(dir);
      const substrate = await buildSubstrate(substrateRoot);
      const summary = {
        substrate_root: substrateRoot,
        manifest: substrate.manifest,
        counts: {
          nodes: substrate.protocolNodes.length,
          relationships: substrate.relationships.length,
          fragments: substrate.fragments.length,
          suggestions: substrate.suggestions.length
        },
        validation: {
          valid: substrate.validation.valid,
          warnings: substrate.validation.warnings.length
        }
      };
      if (options.json) return printJson(commandEnvelope("inspect", summary));
      printJson(summary);
    });

  program.command("query")
    .argument("[source]", "authored substrate directory, portable substrate directory, or .substrate/.json bundle", ".")
    .requiredOption("--kind <kind>", "node_lookup, neighborhood, path, provenance, or trail")
    .option("--node <idOrTitle>", "focus node id or title")
    .option("--from <idOrTitle>", "path source node")
    .option("--to <idOrTitle>", "path target node")
    .option("--depth <number>", "hop depth or path depth", "2")
    .option("--max-paths <number>", "maximum returned paths", "6")
    .option("--relationship-type <types...>", "filter relationship types")
    .option("--node-type <types...>", "filter node types")
    .option("--no-allow-reverse", "disable reverse path traversal")
    .option("--json", "print machine-readable JSON")
    .description("run a canonical XanaNode graph query against a substrate source")
    .action(async (source, options) => {
      const result = await querySubstrate(path.resolve(source), {
        kind: options.kind,
        node: options.node,
        from: options.from,
        to: options.to,
        max_depth: Number(options.depth || 2),
        max_paths: Number(options.maxPaths || 6),
        relationship_types: options.relationshipType,
        node_types: options.nodeType,
        allow_reverse: options.allowReverse
      });
      if (options.json) return printJson(commandEnvelope("query", result));

      printJson(result);
    });

  program.command("export-tiddlywiki")
    .argument("[source]", "authored substrate directory, portable substrate directory, or .substrate/.json bundle", ".")
    .requiredOption("--out <dir>", "TiddlyWiki output directory")
    .option("--input-mode <mode>", "auto, authored, or portable", "auto")
    .option("--include-drafts", "include draft nodes when source is an authored substrate", false)
    .option("--include-private", "include nodes marked private by sharing policy when source is an authored substrate", false)
    .option("--file-name <name>", "output JSON filename", "xananode-tiddlers.json")
    .option("--json", "print machine-readable JSON")
    .description("export a substrate as TiddlyWiki import tiddlers")
    .action(async (source, options) => {
      const sourcePath = path.resolve(source);
      const outputDir = path.resolve(options.out);
      const result = await writeTiddlyWikiArtifacts(sourcePath, outputDir, {
        inputMode: options.inputMode,
        includeDrafts: options.includeDrafts,
        includePrivate: options.includePrivate,
        fileName: options.fileName
      });
      const summary = {
        source: result.sourcePath,
        mode: result.mode,
        output_file: result.outputFile,
        report_file: result.reportFile,
        manifest: result.manifest,
        counts: {
          tiddlers: result.tiddlers.length,
          warnings: result.warnings.length
        },
        warnings: result.warnings
      };
      if (options.json) return printJson(commandEnvelope("export-tiddlywiki", summary));
      console.log(`Wrote TiddlyWiki import to ${result.outputFile}`);
      console.log(`Mode: ${result.mode}`);
      console.log(`Tiddlers: ${result.tiddlers.length}`);
      if (result.warnings.length) console.log(`Warnings: ${result.warnings.length}`);
    });

  program.command("import-tiddlywiki")
    .argument("[source]", "TiddlyWiki JSON export file", ".")
    .requiredOption("--out <dir>", "authored substrate output directory")
    .option("--name <name>", "substrate name")
    .option("--namespace <namespace>", "substrate namespace")
    .option("--version <version>", "substrate version", "0.1.0")
    .option("--repository-url <url>", "repository URL recorded in substrate.json", "local")
    .option("--default-branch <branch>", "default Git branch recorded in substrate.json", "main")
    .option("--json", "print machine-readable JSON")
    .description("import a TiddlyWiki JSON export into an authored XanaNode substrate folder")
    .action(async (source, options) => {
      const sourcePath = path.resolve(source);
      const outputDir = path.resolve(options.out);
      const result = await importTiddlyWikiArtifacts(sourcePath, outputDir, {
        name: options.name,
        namespace: options.namespace,
        version: options.version,
        repositoryUrl: options.repositoryUrl,
        defaultBranch: options.defaultBranch
      });
      const summary = {
        source: sourcePath,
        output_dir: result.rootDir,
        report_file: result.reportFile,
        manifest: result.manifest,
        counts: result.counts
      };
      if (options.json) return printJson(commandEnvelope("import-tiddlywiki", summary));
      console.log(`Imported TiddlyWiki export into ${result.rootDir}`);
      console.log(`Nodes: ${result.counts.nodes}`);
      console.log(`Relationships: ${result.counts.relationships}`);
    });

  await program.parseAsync(argv);
}
