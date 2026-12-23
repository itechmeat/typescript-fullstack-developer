/**
 * Laws for what auth-audit says about options that do not stand in the call
 * of betterAuth(), and about the active organization of a session.
 *
 * Statements:
 *   O1  options in a const object of the same file are read as if they stood
 *       in the call, also through `satisfies`, `as const`, another const and
 *       a spread. What is missing there is a finding.
 *   O2  options that cannot be read give no finding about a missing option.
 *       The call is named once on stderr as not read.
 *   O3  a name means its nearest binding, and a later value of an option wins.
 *   O4  a read of the active organization is left out only where it is compared
 *       with the organization column of the membership table.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-auth-options.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-auth-options-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function run(code: string): { rules: string[]; unread: string[]; asks: boolean } {
  const root = mkdtempSync(join(scratch, "p-"));
  writeFileSync(join(root, "auth.ts"), `import { betterAuth } from "better-auth";\n${code}\n`);
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [join(SKILL, "scripts/auth/auth-audit.ts"), "--root", root],
    { encoding: "utf8", timeout: 30_000 },
  );
  return {
    // The lines "auth.ts:3  warning  <rule>".
    rules: [...stdout.matchAll(/^auth\.ts:(\d+) {2}\w+ {2}(\S+)$/gm)]
      .map(([, line = "", rule = ""]) => `${rule}:${line}`)
      .toSorted(),
    asks: stdout.includes("Does this read decide"),
    unread: stderr.split("\n").filter((line) => line !== ""),
  };
}

function audit(code: string): { rules: string[]; unread: string[] } {
  const { rules, unread } = run(code);
  return { rules, unread };
}

const ADVANCED = '{ disableOriginCheck: false, ipAddress: { ipAddressHeaders: ["x-ip"] } }';
const SAFE = `{ secret, advanced: ${ADVANCED} }`;
const BOTH = (line: number) => [`checks-off-in-tests:${line}`, `client-names-its-address:${line}`];

describe("O1: a const object of the file is read", () => {
  test.each([
    ["a name", (o: string) => `const options = ${o};\na = betterAuth(options);`],
    ["a type", (o: string) => `const options: BetterAuthOptions = ${o};\na = betterAuth(options);`],
    ["satisfies", (o: string) => `const o = ${o} satisfies Options;\na = betterAuth(o);`],
    ["as const", (o: string) => `const o = ${o} as const\na = betterAuth(o as Options);`],
    ["another const", (o: string) => `const b = ${o};\nconst o = b; a = betterAuth(\n o,\n);`],
    ["a spread", (o: string) => `const base = ${o};\na = betterAuth({ ...base, plugins: [] });`],
    ["a cast", (o: string) => `const b = ${o};\na = betterAuth({ ...b } satisfies Options);`],
    ["a function", (o: string) => `const f = () => {\nconst o = ${o}; return betterAuth(o); };`],
  ])("%s", (_, write) => {
    expect(audit(write(SAFE))).toEqual({ rules: [], unread: [] });
    expect(audit(write("{ secret }"))).toEqual({ rules: BOTH(3), unread: [] });
  });

  test("a part of the options", () => {
    const parts = `const advanced = ${ADVANCED};\n`;
    for (const options of [
      "{ advanced }",
      "{ advanced: advanced }",
      "{ advanced: { ...advanced } }",
    ])
      expect(audit(`${parts}a = betterAuth(${options});`)).toEqual({ rules: [], unread: [] });
    const half = "const ipAddress = {}; const advanced = { ipAddress };\n";
    expect(audit(`${half}a = betterAuth({ advanced });`)).toEqual({ rules: BOTH(3), unread: [] });
  });

  test("the other rules on the options see them too", () => {
    const email = `const o = { emailAndPassword: { enabled: true }, emailOTP, advanced: ${ADVANCED} };`;
    expect(audit(`${email}\na = betterAuth(o);`).rules).toEqual([
      "reset-keeps-sessions:3",
      "sign-up-reveals-accounts:3",
    ]);
  });
});

describe("O2: what cannot be read is named, once for a call", () => {
  const unread = ["auth-audit: not read: auth.ts:3 (options of betterAuth() that stand elsewhere)"];
  test.each([
    ["an import", 'import { options } from "./o";\na = betterAuth(options);'],
    ["a result", "const o = build();\na = betterAuth(o);"],
    ["a call", "\na = betterAuth(await build());"],
    ["a parameter", "const make = (options: Options) =>\n  betterAuth(options);"],
    ["a let", "let o = {}; o = build();\na = betterAuth(o);"],
    ["a spread of an import", "\na = betterAuth({ secret, ...base });"],
    ["a part", "\na = betterAuth({ advanced: build() });"],
    ["a shorthand", "\na = betterAuth({ advanced });"],
    ["a spread in the part", "\na = betterAuth({ advanced: { ...base } });"],
    ["an assignment", "const o: Options = {}; o.advanced = build();\na = betterAuth(o);"],
    ["Object.assign", "const o = {}; Object.assign(o, more);\na = betterAuth(o);"],
  ])("%s", (_, code) => {
    expect(audit(code)).toEqual({ rules: [], unread });
  });

  test("only the part that hides something", () => {
    // The origin check would stand in `advanced`, which is read.
    expect(audit("\na = betterAuth({ advanced: { ipAddress: build() } });")).toEqual({
      rules: ["checks-off-in-tests:3"],
      unread,
    });
    // A spread elsewhere hides neither option.
    expect(audit("\na = betterAuth({ plugins: [...more], user: { ...user } });")).toEqual({
      rules: BOTH(3),
      unread: [],
    });
    expect(audit("\na = betterAuth();")).toEqual({ rules: BOTH(3), unread: [] });
  });
});

describe("O3: the nearest binding and the last value", () => {
  test("a parameter hides a const of the file", () => {
    for (const make of [
      "function make(options: Options) { return betterAuth(options); }",
      "const make = (options) => betterAuth(options);",
      "const make = options => betterAuth(options);",
      "const make = ({ options }: Input): Auth => { return betterAuth(options); };",
      "function make(input) { const { options } = input; return betterAuth(options); }",
    ]) {
      const { rules, unread } = audit(`const options = {};\n${make}`);
      expect({ make, rules, count: unread.length }).toEqual({ make, rules: [], count: 1 });
    }
  });

  test("a const of another function is another const", () => {
    const other = `const f = () => { const o = ${SAFE}; return o; };\n`;
    expect(audit(`${other}const o = {}; a = betterAuth(o);`).rules).toEqual(BOTH(3));
    const empty = "const f = () => { const o = {}; return o; };\n";
    expect(audit(`${empty}const o = ${SAFE}; a = betterAuth(o);`).rules).toEqual([]);
    expect(audit(`const o = {};\nif (o) { a = betterAuth(o); }`).rules).toEqual(BOTH(3));
  });

  test("a later value replaces the spread one", () => {
    const base = `const base = ${SAFE};\n`;
    expect(audit(`${base}a = betterAuth({ ...base, advanced: {} });`).rules).toEqual(BOTH(3));
    expect(audit(`${base}a = betterAuth({ advanced: {}, ...base });`).rules).toEqual([]);
    expect(audit(`${base}a = betterAuth({ ...build(), ...base });`)).toEqual({
      rules: [],
      unread: [],
    });
  });
});

describe("O4: the active organization", () => {
  const id = "session.activeOrganizationId";
  test.each([
    `db.select().from(member).where(and(eq(member.organizationId, ${id}), eq(member.userId, u)));`,
    `db.select().from(members).where(eq(${id}, schema.memberTable.organization_id));`,
    `db.query.member.findFirst({ where: (m, { eq }) => eq(m.organizationId, ctx.${id}!) });`,
    `prisma.member.findFirst({ where: { userId, organizationId: ${id} } });`,
    `prisma.member.findUnique({ where: { userId_organizationId: { userId, organizationId: ${id} } } });`,
  ])("left out: %s", (code) => {
    expect(audit(code).rules).toEqual([]);
  });

  test.each([
    `db.select().from(documents).where(eq(documents.organizationId, ${id}));`,
    `db.select().from(documents).innerJoin(member, on).where(eq(documents.organizationId, ${id}));`,
    `db.query.document.findMany({ where: (m, { eq }) => eq(m.organizationId, ${id}) });`,
    `prisma.document.findMany({ where: { organizationId: ${id} } });`,
    `prisma.member.create({ data: { organizationId: ${id} } });`,
    `db.query.member.findFirst({ where: (m, { ne }) => ne(m.organizationId, ${id}) });`,
    `db.select().from(member).where(eq(member.userId, ${id}));`,
    `load(member.organizationId, ${id});`,
    `const organizationId = ${id};`,
  ])("asked about: %s", (code) => {
    expect(run(code)).toEqual({
      rules: ["active-organization-as-right:2"],
      unread: [],
      asks: true,
    });
  });
});
