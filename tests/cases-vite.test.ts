/**
 * Laws for the scripts of the topic `vite`: each repaired behaviour as a
 * table, the violation next to the correct code that looks like it.
 *
 *   V1  vite-audit reads an option of the config however it is written, and
 *       not the options of plugins, the text of strings, or fixed objects.
 *   V2, V3  A type check counts when it can stop the build and checks files.
 *   V4  Versions, .gitignore, folders and prefixes are read as Vite and Git do.
 *   V5  A file that starts Vite is reported unless Bun loads no .env for it.
 *   V6, V7  A value in each form a build writes; all tags that a page needs.
 *   V8  Input that cannot be read is exit 2 with a message.
 *   V9  A workspace: its root is no package to check, `catalog:` has a version,
 *       and a type check of the root that reaches the package counts.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
type Files = Readonly<Record<string, string>>;

const scratch = mkdtempSync(join(tmpdir(), "cases-vite-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Runs a script over the files; `rules` are the findings as "severity rule". */
function run(script: string, files: Files, args: readonly string[] = [], env: Files = {}) {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const command = ["--no-env-file", join(SKILL, "scripts/vite", script), ...args];
  const options = {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env["PATH"], ...env },
  } as const;
  const { status, stdout, stderr } = spawnSync(process.execPath, command, options);
  const rules = [...stdout.matchAll(/^(error|warn) +(\S+)/gm)].map((m) => `${m[1]} ${m[2]}`);
  return { status, stdout, stderr, rules };
}

const VITE = '{"devDependencies":{"vite":"~8.4.6"}}';
const clean = (pkg: object = {}): Files => ({
  "package.json": JSON.stringify({ devDependencies: { vite: "~8.4.6" }, ...pkg }),
  ".gitignore": "dist\n*.local\n",
});
const audit = (files: Files, pkg: object = {}): string[] =>
  run("vite-audit.ts", { ...clean(pkg), ...files }).rules;
const config = (body: string): string[] => audit({ "vite.config.ts": body });

describe("V1: options of the config", () => {
  test.each([
    'error cors-true: export default {"server":{"cors":true}}',
    "error allowed-hosts-true: export default {'server':{'allowedHosts': true}}",
    "error fs-strict-off: export default {server:{fs:{allow:[`${root}/shared`],strict:false}}}",
    "warn optimize-deps-disabled: export default {optimizeDeps:{rolldownOptions:{},disabled:true}}",
    "error cors-true: export default {x:/^https?:\\/\\//, server:{cors:true}}",
    "error cors-true: const server = {cors: true};\nexport default defineConfig({server})",
    "error cors-true: const cors = true;\nexport default {server:{cors}}",
    "error cors-true: export default {server:{...(dev ? {cors:true} : {})}}",
    "error cors-true: export default wrap({server:{cors:true}})",
    "error minify-esbuild: export default {build:{minify:`esbuild`}}",
    "warn manual-chunks-function: export default {o:{manualChunks: id => id}}",
    "warn manual-chunks-function: const manualChunks = f();\nexport default {o:{manualChunks}}",
    "error manual-chunks-object: export default {o:{'manualChunks':{a:['b']}}}",
    "error env-prefix-empty: export default {envPrefix:['VITE_', '']}",
    "error define-process-env: export default {define:{E:JSON.stringify(process.env)}}",
    "error define-process-env: export default {define:{A:JSON.stringify({a:1}),...process.env}}",
    "error define-process-env: const env = loadEnv(mode, cwd(), '');\nexport default {define:{E:JSON.stringify(env)}}",
  ])("%s", (line) => {
    const [rule = "", body = ""] = line.split(/: (.*)/s);
    expect(config(body)).toEqual([rule]);
  });
  test.each([
    "export default {plugins:[mock({cors:true, server:{cors:true}}), sentry({sourcemap:true})]}",
    "export default {define:{N:JSON.stringify('never set cors: true, process.env')}}",
    "export default {/* cors: true */ server:{cors:{origin:['http://a.test']}}}",
    "export default {define:{'process.env':{}, K:JSON.stringify(process.env.K)}}",
    "const env = loadEnv(mode, process.cwd());\nexport default {define:{E:JSON.stringify(env)}}",
    "const all = loadEnv(mode, root, '');\nconst env = {K: all.K};\nexport default {define:{...env}}",
    "export default {o:{manualChunks: undefined}, build:{sourcemap:'hidden'}}",
    "import { esbuild } from './x';\nexport default {test:{sourcemap:true}}",
  ])("clean: %s", (body) => expect(config(body)).toEqual([]));
  test("every config file is read, and the first that Vite takes is the one in use", () => {
    const bad = "export default {server:{cors:true}}";
    const both = (other: string) => audit({ "vite.config.ts": "export default {}", [other]: bad });
    expect(both("vite.config.prod.ts")).toEqual(["error cors-true"]);
    expect(both("vite.config.js")).toContain("error cors-true");
    const scripts = { dev: "vite -c conf/web.ts" };
    expect(audit({ "conf/web.ts": bad }, { scripts })).toEqual(["error cors-true"]);
    expect(audit({}, { scripts })).toEqual(["warn not-checked"]);
  });
});

describe("V2: the type check stops the build", () => {
  const scripts = { typecheck: "bun check", soft: "tsc -b || true", lint: "x", web: "vite build" };
  const build = (body: string, more: Files = {}): boolean =>
    audit({}, { scripts: { ...scripts, ...more, build: body } }).length > 0;
  // The scripts of a table are separated by " / " or a new line.
  test.each([
    [
      true,
      `tsc -b; vite build / tsc -b & vite build / tsc -b || vite build
      tsc -b || true && vite build / tsc --help && vite build / vite --mode production build
      node node_modules/vite/bin/vite.js build / bun run soft && vite build / run-p lint "web {@}" --`,
    ],
    [
      false,
      `npm run -s typecheck && vite build / pnpm --silent typecheck && vite build
      bun --bun run typecheck && vite build / turbo run typecheck && vite build
      tsgo -b && vite build / svelte-check && vite build / astro check && vite build
      tsc -b || exit 1; vite build / tsc -b 2>&1 && NODE_ENV=production vite build
      vite build && tsc -p tsconfig.lib.json / run-p typecheck "web {@}" -- / vite --outDir build`,
    ],
  ])("reported: %p", (expected, table) => {
    for (const body of table.split(/\s*\n\s*| \/ /))
      expect([body, build(body)]).toEqual([body, expected]);
    const prebuild = expected ? "tsc -b; echo done" : "tsc -b";
    expect(build("vite build", { prebuild })).toBe(expected);
  });
});

test("V3: the root that only holds references", () => {
  const files = { "tsconfig.json": '{"files":[],"references":[{"path":"./tsconfig.app.json"}]}' };
  const checks = (typecheck: string): boolean =>
    audit(files, { scripts: { typecheck } }).includes("error typecheck-checks-nothing");
  for (const body of ["tsc", "tsc -p .", "tsc --noEmit -p tsconfig.json", "vue-tsc --noEmit"])
    expect([body, checks(body)]).toEqual([body, true]);
  for (const body of ["tsc -b", "tsc -p tsconfig.app.json", "tsc --version", "cd api && tsc"])
    expect([body, checks(body)]).toEqual([body, false]);
});

describe("V4: the project around the config", () => {
  const range = (vite: string): string[] => audit({}, { devDependencies: { vite } });
  const ignore = (text: string, files: Files = {}): string[] =>
    audit({ ...files, ".gitignore": text });
  test("the version", () => {
    expect(range("~7.1.0")).toEqual(["warn vite-old-major"]);
    for (const wide of ["latest", "*", ">=5", "8", "^8.4.6"])
      expect([wide, range(wide)]).toEqual([wide, ["warn vite-caret-range"]]);
    expect([range("8.4.6"), range("catalog:")]).toEqual([[], ["warn not-checked"]]);
    const above = { "node_modules/vite/package.json": '{"version":"7.1.0"}' };
    const hoisted = run("vite-audit.ts", { ...above, "web/package.json": VITE }, ["--root", "web"]);
    expect(hoisted.rules).toContain("warn vite-old-major");
    expect(audit({}, { peerDependencies: { vite: "^7.0.0 || ^8.0.0" } })).toEqual([]);
  });
  test("an alias of a replaced package", () => {
    expect(range("npm:rolldown-vite@7.1.14")).toContain("warn replaced-package");
    const overrides = { vite: "npm:rolldown-vite@latest" };
    expect(audit({}, { overrides })).toEqual(["warn replaced-package"]);
  });
  test("one cause gives one finding: an old major, no Vite, Vite+, no type check, paths", () => {
    const config7 = { "vite.config.ts": "export default {build:{rollupOptions:{}}}" };
    expect(audit(config7, { devDependencies: { vite: "7.1.0" } })).toEqual(["warn vite-old-major"]);
    expect(audit({ "tsconfig.json": "{" }, { devDependencies: {} })).toEqual([
      "error vite-missing",
    ]);
    expect(audit({}, { devDependencies: { "vite-plus": "1" } })).toEqual(["warn not-checked"]);
    const at = (more: Files) => audit({}, { scripts: { build: "vite build", ...more } });
    expect(at({})).toEqual(["error build-without-typecheck"]);
    expect(at({ check: "tsc -b" })).toEqual(["warn build-without-typecheck"]);
    const paths = '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}';
    const text = (key: string) => `export default {resolve:{alias:{'${key}':'/x'}}}`;
    const mapped = (key: string, pkg: object = {}): string[] =>
      audit({ "tsconfig.json": paths, "vite.config.ts": text(key) }, pkg);
    expect(mapped("~")).toEqual(["warn paths-without-option"]);
    expect([mapped("@"), mapped("~", { imports: { "@/*": "./src/*" } })]).toEqual([[], []]);
  });
  test("vite/client is asked for only by code that needs it", () => {
    const types = (code: string): string[] =>
      audit({ "tsconfig.json": "{}", "src/a.ts": code }).filter((rule) => /types/.test(rule));
    for (const code of ["import.meta.env.X;", 'import "./a.css";', 'import a from "./a.txt?raw";'])
      expect([code, types(code)]).toEqual([code, ["error no-vite-client-types"]]);
    const reference = '/// <reference types="vite/client" />\nimport.meta.env.X;';
    expect([reference, "const s = `import './a.css'`;"].flatMap(types)).toEqual([]);
  });
  test(".gitignore", () => {
    for (const taken of ["!*.local", "!.env.local"])
      expect(ignore(`dist\n*.local\n${taken}\n`)).toEqual(["warn gitignore-local"]);
    for (const dist of ["dist/**", "dist/*", "dist*", "**/dist", "/dist/"])
      expect([dist, ignore(`${dist}\n.env.*\n`)]).toEqual([dist, []]);
    const other = { "vite.config.ts": "export default {build:{outDir:'build'}}" };
    expect(ignore("build\n*.local\n", other)).toEqual([]);
    expect(ignore("dist\n*.local\n", other)).toEqual(["warn gitignore-dist"]);
  });
  test("folders and prefixes of the config", () => {
    const at = (name: string, text: string, options: string): string[] =>
      audit({ [name]: text, "vite.config.ts": `export default {${options}}` });
    expect(at("static/.env", "", "publicDir:'static'")).toEqual(["error public-forbidden-file"]);
    expect(at("public/.env", "", "publicDir:false")).toEqual([]);
    expect(at("public/.env", "", "publicDir:pick()")).toEqual(["warn not-checked"]);
    const prefixed = "envDir:resolve(__dirname,'env'),envPrefix:['VITE_','PUBLIC_']";
    expect(at("env/.env", "PUBLIC_SECRET=x", prefixed)).toEqual(["error public-secret-name"]);
  });
  test.each([
    ["API_SECRET AUTH_TOKEN DB_PASSWORD PRIVATE_KEY DATABASE_URL", ["error public-secret-name"]],
    ["FIREBASE_API_KEY LOG_DSN", ["warn public-secret-name"]],
    ["AUTHOR_NAME OIDC_AUTHORITY MAX_TOKENS AUTH_URL SENTRY_DSN PASSWORD_LENGTH", []],
  ])("the names %s give %p", (names, expected) => {
    for (const key of names.split(" "))
      expect([key, audit({ ".env": `VITE_${key}=1` })]).toEqual([key, expected]);
  });
  test("files in public/", () => {
    const at = (name: string, text: string): string[] => audit({ [`public/${name}`]: text });
    expect(at("a/.git/config", "x")).toEqual(["error public-forbidden-file"]);
    expect(at("a/b.ts", "export {}")).toEqual(["error public-forbidden-file"]);
    expect([at("a/b.ts", "G@\u0011"), at("ca.crt", "x")]).toEqual([[], []]);
  });
  test("a tsconfig with a base", () => {
    const app = '{"extends":"./base.json","include":["src"]}';
    const base = (options: string): Files => ({ "tsconfig.app.json": app, "base.json": options });
    expect(audit(base('{"compilerOptions":{"isolatedModules":true}}'))).toEqual([]);
    expect(audit(base("{}"))).toEqual(["error not-isolated"]);
    for (const text of [app, '{"include":["src"'])
      expect(audit({ "tsconfig.app.json": text })).toEqual(["warn tsconfig-unreadable"]);
    // One cause in two files is one finding.
    expect(audit({ "tsconfig.json": app, "tsconfig.a.json": app })).toEqual([
      "warn tsconfig-unreadable",
    ]);
  });
});

describe("V5: files that start Vite", () => {
  const CALL = 'const { build } = await import("vite");\nawait build();\n';
  const loads = (files: Files, scripts: Files = {}): boolean =>
    audit(files, { scripts }).includes("warn bun-env-loading");
  test("every form of the import, and no comment, string or other function", () => {
    const star = 'import * as vite from "vite";\nawait vite.createServer({});\n';
    expect(loads({ "build.ts": CALL })).toBe(true);
    expect(loads({ "src/server/dev.tsx": star })).toBe(true);
    expect(loads({ "build.cts": 'const vite = require("vite");\nvite.build();\n' })).toBe(true);
    const comment = '// import { build } from "vite"\n';
    const text = 'const s = `import { build } from "vite"`;\n';
    const other = 'import { mergeConfig } from "vite";\nexport const c = mergeConfig;\n';
    expect(loads({ "a.ts": comment, "b.ts": text, "c.ts": other })).toBe(false);
  });
  test.each([
    [["bun build.ts --no-env-file"], "", true],
    [["bun build.ts"], "[test]\nenv = false", true],
    [["bun --no-env-file build.ts", "bun build.ts"], "", true],
    [["bun --no-env-file build.ts"], "", false],
    [["bun build.ts"], "env = false # c", false],
    [["tsx watch build.ts"], "", false],
  ])("%p with bunfig %p: %p", ([a = "", b = ""], bunfig, expected) =>
    expect(loads({ "build.ts": CALL, "bunfig.toml": bunfig }, { a, b })).toBe(expected),
  );
});

describe("V6: bundle-leak-scan", () => {
  const leak = (env: string, bundle: string, args: string[] = [], shell: Files = {}) =>
    run("bundle-leak-scan.ts", { ".env": env, "dist/a.js": bundle }, args, shell);
  const FOUND = ["error secret-value"];
  test.each([
    ["Q='pa\\ss-word-1234'", 'x="pa\\\\ss-word-1234"'],
    ['Q="line-one-aaaa\nline-two-bbbb"', 'x="line-one-aaaa\\nline-two-bbbb"'],
    ['Q="line-one-aaaa\nline-two-bbbb"', "x=`line-one-aaaa\nline-two-bbbb`"],
    ["Q='pa\"ss-word-1234'", 'x="pa\\"ss-word-1234"'],
    ['Q="it\'s-a-password"', "x='it\\'s-a-password'"],
    ["PW=abc12\nQ=postgres://u:${PW}@h/db", 'x="postgres://u:abc12@h/db"'],
    ["Q=${NONE:-fallback-value}", 'x="fallback-value"'],
    ["Q=pa\\$word-12345", 'x="pa$word-12345"'],
    ["Q=abcdefghi#def", 'x="abcdefghi"'],
    ["Q-10=dashkey-secret-1", 'x="dashkey-secret-1"'],
    ["Q=correct-horse-battery", 'a="\0";x="correct-horse-battery"'],
  ])("%p in %p", (env, bundle) => {
    expect(leak(env, bundle).rules).toEqual(FOUND);
    expect(leak(env, 'x="something else"').rules).toEqual([]);
  });
  test("a named secret is looked for or refused", () => {
    const named = (value: string, args: string[] = []) =>
      leak("A=somevalue-xyz", "x='s3cr3t'", ["--secret-name", "T", ...args], { T: value });
    expect([named("").status, named("s3cr3t").status]).toEqual([2, 2]);
    expect(named("s3cr3t", ["--min-length", "6"]).rules).toEqual(FOUND);
  });
  test("an example file holds no secret, and a value that is public too is a warning", () => {
    const files = { ".env.example": "K=your-api-key", "dist/a.js": 'x="your-api-key"' };
    expect(run("bundle-leak-scan.ts", files).rules).toEqual(["warn no-secret-checked"]);
    const bundle = 'x="Acme Portal"';
    expect(leak("NAME=Acme Portal\nVITE_NAME=$NAME", bundle).rules).toEqual(["warn secret-value"]);
    expect(leak("SECRET=Acme Portal\nVITE_NAME=$SECRET", bundle).rules).toEqual(FOUND);
  });
  test("keys, metadata and forbidden files", () => {
    const rules = (name: string, text: string): string[] =>
      run("bundle-leak-scan.ts", { ".env": "A=somevalue-xyz", [`dist/${name}`]: text }).rules;
    const head = "-----BEGIN PRIVATE KEY-----";
    expect(rules("a.js", `x="${head}\\nMIIEvQIBADANBgkqhkiG"`)).toEqual(["error private-key"]);
    expect(rules("a.js", `x.startsWith("${head}")`)).toEqual([]);
    expect(rules("client/.vite/manifest.json", "{}")).toEqual(["warn build-metadata"]);
    expect(rules(".git/config", "x")).toEqual(["error forbidden-file"]);
    expect(rules("v/seg.ts", "G@\u0011")).toEqual([]);
  });
});

describe("V7: manifest-tags", () => {
  const tags = (manifest: object, args: string[] = []) =>
    run("manifest-tags.ts", { "dist/.vite/manifest.json": JSON.stringify(manifest) }, args);
  const main = { file: "main.js", isEntry: true };
  test("the one stylesheet of an app without CSS splitting comes first", () => {
    const { stdout } = tags({ "src/main.ts": main, "style.css": { file: "assets/s.css" } });
    expect(stdout).toMatch(/href="\/assets\/s\.css"[^]*src="\/main\.js"/);
  });
  test("a legacy chunk is left out and refused by name; a file of that name is not", () => {
    const twin = { ...main, file: "main-legacy.js" };
    const both = { "src/main.ts": main, "src/main-legacy.ts": twin };
    expect(tags(both).stdout).not.toContain("legacy");
    expect(tags(both).stderr).toContain("src/main-legacy.ts");
    expect(tags(both, ["--entry", "src/main-legacy.ts"]).status).toBe(2);
    expect(tags({ "src/main-legacy.ts": twin }).stdout).toContain("main-legacy.js");
  });
  test("an import without an entry and a name of every object are input errors", () => {
    const cut = { "src/main.ts": { ...main, imports: ["_gone.js"] } };
    expect(tags(cut).stderr).toContain("_gone.js");
    expect(tags({ "src/main.ts": main }, ["--entry", "toString"]).status).toBe(2);
  });
});

describe("V9: a workspace", () => {
  const json = JSON.stringify;
  const WEB = "apps/web/package.json";
  const root = (more: object = {}): Files => ({
    "package.json": json({ workspaces: ["apps/*", "!apps/old"], ...more }),
    "apps/old/package.json": VITE,
  });
  const at = (files: Files, folder = "."): ReturnType<typeof run> =>
    run("vite-audit.ts", { ...clean(), [WEB]: VITE, ...files }, ["--root", folder]);

  test("the root names the packages that have Vite, and is no pass", () => {
    const pnpm = { "package.json": "{}", "pnpm-workspace.yaml": "packages: [apps/*, '!apps/old']" };
    for (const files of [root(), { ...root(), ...pnpm }]) {
      const { status, stdout, stderr } = at(files);
      expect([status, stdout]).toEqual([2, ""]);
      expect(stderr).toMatch(/nothing was checked[^]*\n {2}vite-audit\.ts --root apps\/web\n$/);
    }
    // Without Vite anywhere, or with a root that starts it unnamed, it is the violation.
    const missing = ["error vite-missing"];
    expect(at({ ...root(), [WEB]: "{}" }).rules).toEqual(missing);
    expect(at({ ...root(), "vite.config.ts": "export default {}" }).rules).toEqual(missing);
    expect(at(root({ scripts: { dev: "vite" } })).rules).toEqual(missing);
    expect(at(root({ scripts: { dev: "bun --filter vite dev" } })).status).toBe(2);
    const hoisted = root({ devDependencies: { vite: "~8.4.6" } });
    expect(at(hoisted).rules).toEqual(["warn not-checked"]);
  });

  test("the version behind catalog:", () => {
    const version = (range: string, files: Files): string[] =>
      at({ ...files, [WEB]: json({ devDependencies: { vite: range } }) }, "apps/web").rules;
    const yaml = (text: string): Files => ({
      ...root(),
      "pnpm-workspace.yaml": `packages: [apps/*]\n${text}`,
    });
    const old = { vite: "~7.1.0" };
    const inside = { workspaces: { packages: ["apps/*"], catalogs: { x: old } } };
    for (const [range, files] of [
      ["catalog:", root({ catalog: old })],
      ["catalog:x", root({ catalogs: { x: old } })],
      ["catalog:x", root(inside)],
      ["catalog:default", root({ workspaces: { packages: ["apps/*"], catalog: old } })],
      ["catalog:", yaml("catalog: { vite: ~7.1.0 }")],
      ["catalog:x", yaml("catalogs: { x: { vite: ~7.1.0 } }")],
    ] as const)
      expect([range, files, version(range, files)]).toEqual([
        range,
        files,
        ["warn vite-old-major"],
      ]);
    expect(version("catalog:", root({ catalog: { vite: "~8.4.6" } }))).toEqual([]);
    expect(version("catalog:", root({ catalog: { vite: "^8.4.6" } }))).toEqual([
      "warn vite-caret-range",
    ]);
    const unknown = ["warn not-checked"];
    expect(version("catalog:y", root({ catalog: old }))).toEqual(unknown);
    // Another package under the name vite: 1.6.0 is no old Vite.
    expect(version("catalog:", root({ catalog: { vite: "npm:@acme/vite-core@1.6.0" } }))).toEqual(
      unknown,
    );
  });

  test("a type check of the root counts when it reaches the package", () => {
    const build = json({ devDependencies: { vite: "~8.4.6" }, scripts: { build: "vite build" } });
    const app = "apps/web/tsconfig.json";
    const isolated = '{"compilerOptions":{"isolatedModules":true}}';
    const severity = (typecheck: string, tsconfig: string): string | undefined => {
      const files = { ...root({ scripts: { typecheck } }), "tsconfig.json": tsconfig };
      const { rules } = at({ ...files, [WEB]: build, [app]: isolated }, "apps/web");
      return rules.find((rule) => rule.endsWith("build-without-typecheck"))?.split(" ")[0];
    };
    const solution = '{"files":[],"references":[{"path":"./apps/web"}]}';
    const other = '{"files":[],"references":[{"path":"./apps/api"}]}';
    for (const [script, tsconfig] of [
      ["bun check", solution],
      ["tsc -b", solution],
      ["tsc --noEmit", "{}"],
      ["tsc --noEmit", '{"include":["apps/*/src"]}'],
      ["tsc --noEmit", '{"include":["**/*.ts"]}'],
      ["tsc -p apps/web", other],
      ["pnpm -r exec tsc --noEmit", other],
    ] as const)
      expect([script, tsconfig, severity(script, tsconfig)]).toEqual([script, tsconfig, "warn"]);
    for (const [script, tsconfig] of [
      ["bun check", other],
      ["tsc --noEmit", solution],
      ["tsc --noEmit", '{"include":["packages/*/src","scripts"]}'],
      ["tsc --noEmit", '{"exclude":["apps"]}'],
      ["tsc -p apps/api", solution],
      ["turbo run typecheck", solution],
      ["oxlint", solution],
    ] as const)
      expect([script, tsconfig, severity(script, tsconfig)]).toEqual([script, tsconfig, "error"]);
  });
});

test("V4: paths and the aliases of the config", () => {
  const paths = '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}';
  const at = (body: string): string[] => audit({ "tsconfig.json": paths, "vite.config.ts": body });
  const list = (find: string): string => `export default {resolve:{alias:[{find:${find}}]}}`;
  const found = ["warn paths-without-option"];
  const unknown = ["warn not-checked"];
  for (const body of [
    list("/^@\\//"),
    list("/^[~@]\\/(.*)$/g"),
    list("'@'"),
    "const r = {alias:{'@':'/x'}};\nexport default {resolve: r}",
    "const alias = [{find:/^@\\//}];\nexport default {resolve:{alias}}",
    "const r = {tsconfigPaths:true};\nexport default {resolve: r}",
  ])
    expect([body, at(body)]).toEqual([body, []]);
  for (const body of [
    list("/^~\\//"),
    list("/^@\\/lib\\//"),
    "export default {resolve:{dedupe:['@acme/x', ...more]}}",
    "const r = {alias:{'~':'/x'}};\nexport default {resolve: r}",
    "export default {}",
  ])
    expect([body, at(body)]).toEqual([body, found]);
  for (const body of [
    "import { r } from './r';\nexport default {resolve: r}",
    "import { resolve } from './r';\nexport default {resolve}",
    "export default {resolve:{...shared}}",
    "export default {resolve:{alias:{...shared}}}",
    "export default {resolve:{alias:{[NAME]:'/x'}}}",
    "export default {resolve:{alias:aliases()}}",
    "export default {resolve:{alias:[...shared]}}",
    list("NAME"),
    list("new RegExp(NAME)"),
  ])
    expect([body, at(body)]).toEqual([body, unknown]);
});

test("V8: what cannot be read is exit 2, without a stack trace", () => {
  // A folder in the place of a file cannot be read by any user, root included.
  const folder = { "vite.config.ts/x": "", "dist/a.js": "x" };
  const results = [
    run("vite-audit.ts", { ...clean(), ...folder }),
    run("bundle-leak-scan.ts", { ...folder, ".env/x": "" }),
    run("bundle-leak-scan.ts", folder, ["--env-dir", "typo"]),
  ];
  for (const { status, stderr } of results)
    expect([status, /\n\s+at /.test(stderr)]).toEqual([2, false]);
});
