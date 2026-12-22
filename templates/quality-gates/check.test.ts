import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { checkItem, discover, REASONS, run } from "./check.ts";
import type { Item } from "./check.ts";

/**
 * A check script is code that says "all is well". These tests are about
 * the ways it could say so wrongly. Keep one test per way; replace the
 * cases of the SUBJECT.
 */

const item = (name: string, content: unknown): Item => ({ name, content });
const reasons = (items: readonly Item[]): string[] =>
  run(items, checkItem).findings.map((finding) => finding.reason);

describe("the skeleton cannot pass without checking", () => {
  test("no item discovered is a failure, not an empty pass", () => {
    const report = run([], checkItem);
    expect(report.ok).toBe(false);
    expect(report.findings.map((finding) => finding.reason)).toEqual(["nothing-discovered"]);
  });

  test("items discovered and none checked is a failure of its own", () => {
    const report = run([item("a/package.json", null), item("b/package.json", null)], checkItem);
    expect(report.ok).toBe(false);
    expect(report.checked).toBe(0);
    expect(report.findings.map((finding) => finding.reason)).toEqual([
      "unreadable",
      "unreadable",
      "nothing-checked",
    ]);
  });

  test("one unreadable item fails the run although the others are fine", () => {
    const report = run(
      [item("a/package.json", { dependencies: {} }), item("b/package.json", null)],
      checkItem,
    );
    expect(report.ok).toBe(false);
    expect(report.checked).toBe(1);
    expect(report.findings).toEqual([
      {
        reason: "unreadable",
        item: "b/package.json",
        message: "b/package.json could not be read or parsed",
      },
    ]);
  });

  test("the report counts what was checked, not what was found", () => {
    const report = run(
      [item("a/package.json", { dependencies: {} }), item("b/package.json", null)],
      checkItem,
    );
    expect([report.discovered, report.checked]).toEqual([2, 1]);
  });

  test("every reason a finding carries is in the closed set", () => {
    const all = run(
      [item("a", null), item("b", []), item("c", { dependencies: { x: "^1.0.0" } })],
      checkItem,
    ).findings;
    for (const finding of all) expect(REASONS).toContain(finding.reason);
  });
});

// SUBJECT: the rule "every dependency is pinned to an exact version".
describe("the rule", () => {
  test("passes on exact versions and non-range references", () => {
    const content = {
      dependencies: { a: "1.2.3", b: "2.0.0-rc.1", c: "workspace:*", d: "catalog:" },
      devDependencies: { e: "0.0.1" },
    };
    expect(run([item("package.json", content)], checkItem)).toEqual({
      ok: true,
      discovered: 1,
      checked: 1,
      findings: [],
    });
  });

  test.each([["^1.2.3"], ["~1.2.3"], [">=1"], ["1.x"], ["*"], ["latest"], [""], [1]])(
    "refuses the range %p",
    (version) => {
      expect(reasons([item("package.json", { dependencies: { a: version } })])).toEqual([
        "rule-broken",
      ]);
    },
  );

  test("the finding is attributed to the item and the field that broke the rule", () => {
    const report = run(
      [
        item("ok/package.json", { dependencies: { a: "1.0.0" } }),
        item("bad/package.json", { devDependencies: { b: "^2.0.0" } }),
      ],
      checkItem,
    );
    expect(report.findings).toEqual([
      {
        reason: "rule-broken",
        item: "bad/package.json",
        message: 'devDependencies.b is "^2.0.0". Pin the exact version',
      },
    ]);
  });

  test("a shape the rule does not understand is refused, not passed over", () => {
    expect(reasons([item("package.json", [])])).toEqual(["unreadable"]);
    expect(reasons([item("package.json", { dependencies: ["a"] })])).toEqual(["unreadable"]);
  });
});

describe("discover", () => {
  let root = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "check-template-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };

  test("finds every package.json, leaves out node_modules and dot folders, and keeps a broken file as an item", () => {
    write("package.json", '{"dependencies":{"a":"1.0.0"}}');
    write("packages/x/package.json", "{ not json");
    write("node_modules/dep/package.json", '{"dependencies":{"a":"^1.0.0"}}');
    write(".cache/copy/package.json", '{"dependencies":{"a":"^1.0.0"}}');
    const items = discover(root);
    expect(items.map((found) => found.name)).toEqual(["package.json", "packages/x/package.json"]);
    expect(items[1]?.content).toBeNull();
    expect(run(items, checkItem).ok).toBe(false);
  });

  test("an empty tree gives no item, which the run then refuses", () => {
    expect(run(discover(root), checkItem).findings.map((finding) => finding.reason)).toEqual([
      "nothing-discovered",
    ]);
  });
});
