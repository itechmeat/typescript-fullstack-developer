#!/usr/bin/env bun
/**
 * Prints which slice uses which, and compares the graph with the edges that
 * `architecture.json` allows. The layer check of the topic quality-gates
 * finds a ring of files; two slices that use each other through different
 * files are a ring that no file is part of, and only this script sees it.
 *
 *   bun slice-graph.ts [<folder> | --root <folder>] [--json]
 *
 * A slice is a folder directly under a "root" of the list "slices". An edge is
 * an import of a file in another slice, by a relative path or by an alias of
 * `imports` in package.json or `paths` in tsconfig.json. Type-only imports
 * count. Tests do not: a test may set up whatever it needs (*.test.*, *.spec.*,
 * and the folders test, tests, e2e, __tests__ and __mocks__ in a slice). Reported:
 *
 *   undeclared-use  a slice uses another and architecture.json does not say so
 *   stale-use       architecture.json allows an edge that is not in the code
 *   slice-cycle     slices that use each other, directly or in a ring
 *   unlisted-slice  a slice that architecture.json does not name
 *   stale-slice     a slice in architecture.json that has no folder
 *   loose-file      a file beside the slices that belongs to none
 *
 * Printed as "not checked", and no finding: an edge between slices of two roots,
 * for which architecture.json has no line, and an alias that leads to no file.
 * Not seen: a computed path and `import.meta.glob`.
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
import { join, relative } from "node:path";

import {
  importsOf,
  InputError,
  isTestFile,
  localFile,
  printFindings,
  printResult,
  readArchitecture,
  readArgs,
  readRoot,
  runScript,
  shownFrom,
  sourceFiles,
  type Finding,
  type SliceRule,
} from "./source.ts";

const USAGE = `Usage: bun slice-graph.ts [<folder> | --root <folder>] [--json]

Prints which slice uses which and compares it with architecture.json.

  --root <folder>  the root of the workspace, also as <folder> (default: the current folder)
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

function graphOf(root: string, rule: SliceRule, rules: readonly SliceRule[]) {
  const folder = join(root, rule.root);
  if (!existsSync(folder)) throw new InputError(`the slice root ${rule.root} does not exist`);
  const shown = shownFrom(root);
  const files = sourceFiles(folder, true);
  if (files.length === 0) throw new InputError(`${rule.root} holds no source file`);

  /** The slice of a file, "" for a file beside the slices, undefined outside the root. */
  const sliceOf = (path: string): string | undefined => {
    const parts = relative(folder, path).split(/[\\/]/);
    if (parts[0] === "..") return undefined;
    return parts.length === 1 ? "" : parts[0];
  };

  /** The slice of a file under one of the other roots, with the root. */
  const elsewhere = (path: string): string | undefined => {
    const other = rules.find(({ root: at }) => shown(path).startsWith(`${at}/`));
    const [slice, ...rest] = shown(path)
      .slice((other?.root.length ?? 0) + 1)
      .split("/");
    return other === undefined || rest.length === 0 ? undefined : `${other.root}/${slice}`;
  };

  const findings: Finding[] = [];
  const notChecked = new Set<string>();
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
    if (isTestFile(relative(join(folder, from), file))) continue;
    for (const { specifier, line } of importsOf(readFileSync(file, "utf8"), file)) {
      const target = localFile(file, specifier);
      if (target === undefined) continue;
      const to = target === null ? undefined : sliceOf(target);
      if (to === undefined) {
        const other = target === null ? undefined : elsewhere(target);
        if (other !== undefined) notChecked.add(`${rule.root}/${from} uses ${other}, another root`);
        if (target === null && !specifier.startsWith("."))
          notChecked.add(`${shown(file)}:${line} "${specifier}" is an alias that leads to no file`);
      }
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
  return { slices, edges: [...edges.values()], findings, notChecked: [...notChecked] };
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
    const { slices, edges, findings, notChecked } = graphOf(root, rule, rules);
    return {
      root: rule.root,
      slices,
      edges,
      notChecked,
      findings: [...findings, ...compare(rule, slices, edges)],
    };
  });
  const findings = graphs.flatMap((graph) => graph.findings);
  const notChecked = graphs.flatMap((graph) => graph.notChecked);
  if (args.has("--json"))
    console.log(
      JSON.stringify(
        {
          roots: graphs.map((g) => ({ root: g.root, slices: g.slices, edges: g.edges })),
          findings,
          notChecked,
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
    printResult(findings, notChecked);
  }
  return findings.length === 0 ? 0 : 1;
});
