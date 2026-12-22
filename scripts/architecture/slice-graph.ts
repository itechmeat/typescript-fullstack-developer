#!/usr/bin/env bun
/**
 * Prints which slice uses which, and compares the graph with the edges that
 * `architecture.json` allows. The layer check of the topic quality-gates
 * finds a ring of files; two slices that use each other through different
 * files are a ring that no file is part of, and only this script sees it.
 *
 *   bun slice-graph.ts [--root <folder>] [--json]
 *
 * A slice is a folder directly under a "root" of the list "slices". An edge is
 * an import of a file in another slice, by a relative path or by an alias of
 * the `imports` field in the nearest package.json. Type-only imports count.
 * Tests do not: a test may set up whatever it needs. Reported:
 *
 *   undeclared-use  a slice uses another and architecture.json does not say so
 *   stale-use       architecture.json allows an edge that is not in the code
 *   slice-cycle     slices that use each other, directly or in a ring
 *   unlisted-slice  a slice that architecture.json does not name
 *   stale-slice     a slice in architecture.json that has no folder
 *   loose-file      a file beside the slices that belongs to none
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding
 *   2  input error (no architecture.json, no slice roots, a root without a
 *      source file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import {
  importsOf,
  InputError,
  isRecord,
  isTestFile,
  printFindings,
  readArchitecture,
  readArgs,
  readJson,
  readRoot,
  resolveFile,
  runScript,
  shownFrom,
  sourceFiles,
  type Finding,
  type SliceRule,
} from "./source.ts";

const USAGE = `Usage: bun slice-graph.ts [--root <folder>] [--json]

Prints which slice uses which and compares it with architecture.json.

  --root <folder>  the root of the workspace (default: the current folder)
  --json           print the graph and the findings as JSON
  --help           print this text

Exit codes: 0 no finding, 1 findings, 2 input error.`;

const FILE = "architecture.json";

interface Edge {
  readonly from: string;
  readonly to: string;
  /** Where the first import stands. */
  readonly file: string;
  readonly line: number;
  readonly imports: number;
}

/** The aliases of the nearest package.json, longest prefix first: `#app/*` to the folder. */
function aliasesOf(folder: string): readonly (readonly [prefix: string, target: string])[] {
  let at = folder;
  while (!existsSync(join(at, "package.json"))) {
    if (dirname(at) === at) return [];
    at = dirname(at);
  }
  const { imports } = readJson(join(at, "package.json"));
  if (!isRecord(imports)) return [];
  return Object.entries(imports)
    .flatMap(([key, target]) =>
      typeof target === "string"
        ? [[key.replace(/\*$/, ""), join(at, target.replace(/\*$/, ""))] as const]
        : [],
    )
    .toSorted((a, b) => b[0].length - a[0].length);
}

/** The groups of slices that reach each other. */
function rings(edges: readonly Edge[]): string[][] {
  const next = Map.groupBy(edges, (edge) => edge.from);
  const reach = (start: string): Set<string> => {
    const seen = new Set<string>();
    const queue = [start];
    for (let at = queue.pop(); at !== undefined; at = queue.pop())
      for (const { to } of next.get(at) ?? [])
        if (!seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
    return seen;
  };
  const from = new Map([...next.keys()].map((slice) => [slice, reach(slice)]));
  const groups = [...from]
    .filter(([slice, seen]) => seen.has(slice))
    .map(([slice, seen]) => [...seen].filter((other) => from.get(other)?.has(slice)).toSorted());
  return [...new Map(groups.map((group) => [group.join(), group])).values()];
}

function graphOf(root: string, rule: SliceRule) {
  const folder = join(root, rule.root);
  if (!existsSync(folder)) throw new InputError(`the slice root ${rule.root} does not exist`);
  const shown = shownFrom(root);
  const files = sourceFiles(folder);
  if (files.length === 0) throw new InputError(`${rule.root} holds no TypeScript file`);
  const aliases = aliasesOf(folder);

  /** The slice of a file, "" for a file beside the slices, undefined outside the root. */
  const sliceOf = (path: string): string | undefined => {
    const parts = relative(folder, path).split(/[\\/]/);
    if (parts[0] === "..") return undefined;
    return parts.length === 1 ? "" : parts[0];
  };

  const findings: Finding[] = [];
  const edges = new Map<string, Edge>();
  for (const file of files) {
    const from = sliceOf(file) ?? "";
    if (from === "") {
      findings.push({
        kind: "loose-file",
        file: shown(file),
        detail: "stands beside the slices. Move it into the slice that owns it",
      });
      continue;
    }
    if (isTestFile(shown(file))) continue;
    for (const { specifier, line } of importsOf(readFileSync(file, "utf8"))) {
      const alias = aliases.find(([prefix]) => specifier.startsWith(prefix));
      if (alias === undefined && !specifier.startsWith(".")) continue;
      const path =
        alias === undefined ? specifier : join(alias[1], specifier.slice(alias[0].length));
      const target = resolveFile(file, path);
      const to = target === null ? undefined : sliceOf(target);
      if (to === undefined || to === "" || to === from) continue;
      const key = `${from} ${to}`;
      const known = edges.get(key);
      edges.set(key, {
        from,
        to,
        file: shown(file),
        line,
        ...known,
        imports: (known?.imports ?? 0) + 1,
      });
    }
  }
  const slices = [...new Set(files.map((file) => sliceOf(file) ?? ""))].filter(
    (name) => name !== "",
  );
  return { slices, edges: [...edges.values()], findings };
}

function compare(rule: SliceRule, slices: readonly string[], edges: readonly Edge[]): Finding[] {
  const findings: Finding[] = [];
  for (const slice of slices)
    if (!rule.uses.has(slice))
      findings.push({
        kind: "unlisted-slice",
        file: `${rule.root}/${slice}`,
        detail: `is not in ${FILE}. Add it with the slices it may use`,
      });
  for (const [slice, uses] of rule.uses) {
    if (!slices.includes(slice)) {
      findings.push({
        kind: "stale-slice",
        file: FILE,
        detail: `${rule.root}/${slice} does not exist. Remove the entry`,
      });
      continue;
    }
    for (const use of uses)
      if (!edges.some((edge) => edge.from === slice && edge.to === use))
        findings.push({
          kind: "stale-use",
          file: FILE,
          detail: `${slice} does not use ${use} in ${rule.root}. Remove it from "uses"`,
        });
  }
  for (const { from, to, file, line } of edges)
    if (rule.uses.has(from) && !rule.uses.get(from)?.includes(to))
      findings.push({
        kind: "undeclared-use",
        file,
        line,
        detail: `the slice ${from} uses ${to}, and ${FILE} does not allow it`,
      });
  for (const ring of rings(edges))
    findings.push({
      kind: "slice-cycle",
      file: rule.root,
      detail: `use each other: ${ring.join(", ")}. Join them, or pass one edge in from the composition root`,
    });
  return findings;
}

runScript(USAGE, (argv) => {
  const args = readArgs(argv, ["--root"], ["--json"]);
  const root = readRoot(args.value("--root"));
  const { slices: rules } = readArchitecture(root);
  if (rules.length === 0) throw new InputError(`${FILE} names no slice root under "slices"`);

  const graphs = rules.map((rule) => {
    const { slices, edges, findings } = graphOf(root, rule);
    return {
      root: rule.root,
      slices,
      edges,
      findings: [...findings, ...compare(rule, slices, edges)],
    };
  });
  const findings = graphs.flatMap((graph) => graph.findings);
  if (args.has("--json"))
    console.log(
      JSON.stringify(
        {
          roots: graphs.map((g) => ({ root: g.root, slices: g.slices, edges: g.edges })),
          findings,
        },
        null,
        2,
      ),
    );
  else {
    for (const graph of graphs) {
      console.log(`${graph.root}: ${graph.slices.length} slice(s), ${graph.edges.length} edge(s)`);
      for (const { from, to, imports } of graph.edges)
        console.log(`  ${from} -> ${to} (${imports} import(s))`);
    }
    printFindings(findings);
    console.log(findings.length === 0 ? "ok: no finding" : `${findings.length} finding(s)`);
  }
  return findings.length === 0 ? 0 : 1;
});
