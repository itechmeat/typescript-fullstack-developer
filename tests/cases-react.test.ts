/**
 * Laws and controls for the scripts of the topic `react`.
 *
 * Statements:
 *   R1  react-scan reports a violation in the forms real projects write, and
 *       nothing for the code next to it that only looks like one.
 *   R2  Text that is not code (a comment, a string, a regular expression, a
 *       template, JSX text) holds no finding and hides none after it.
 *   R3  The checks of package.json and the Vite config judge a range by the
 *       majors it allows, and say when a version or a config is not known.
 *   R4  Input that cannot be read is exit 2 with a message in both scripts.
 *   R5  compiler-report lists what the compiler is silent about: a file it
 *       cannot parse, a file that opted out, a component it did not see.
 *   R6  A file is judged by the package that owns it, and `catalog:` has a
 *       version.
 *
 * R5 runs against a stand-in for Babel: a source file is the JSON of the tree
 * and of the events the compiler sends (recorded from the real one).
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-react.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCAN = join(SKILL, "scripts/react/react-scan.ts");
const REPORT = join(SKILL, "scripts/react/compiler-report.ts");

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".react-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;

let counter = 0;
function run(script: string, files: Files, args: readonly string[] = []) {
  counter += 1;
  const root = join(scratch, `p${counter}`);
  for (const [name, text] of Object.entries({ "src/keep.ts": "export {};\n", ...files })) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const done = spawnSync(process.execPath, [script, "--root", root, ...args], {
    cwd: root,
    encoding: "utf8",
  });
  return { code: done.status, out: done.stdout, err: done.stderr };
}

/** The rules react-scan printed, one per finding: `file:line severity rule: message`. */
const rulesIn = (out: string): string[] =>
  [...out.matchAll(/^\S+ (?:error|warning) ([\w-]+): /gm)].map((match) => match[1] ?? "");

const COMPILER = { "babel-plugin-react-compiler": "1.0.0" };
const APP = JSON.stringify({
  dependencies: { react: "^19.3.1", "react-dom": "^19.3.1" },
  devDependencies: COMPILER,
});

/**
 * Per rule the code it must find (+) and must leave alone (-). `\n` is a line
 * break, `~` a backtick. The file is a .tsx unless the code starts with JS.
 */
const CASES: Readonly<Record<string, string>> = {
  "fetch-in-effect": String.raw`
+ useEffect(function load() { fetch("/a").then(setX); }, []);
+ useEffect(() => void fetch("/a").then(setX), []);
+ useEffect((): void => { axios.get<User>("/a").then(setX); }, []);
+ useEffect(() => { ${"step(); ".repeat(90)} fetch("/a"); }, []);
- useEffect(() => { document.title = t; }, [t]);\nconst save = () => fetch("/save");
- useEffect(() => { log(")"); }, []);\nuseMutation({ mutationFn: () => fetch("/x") });`,
  "random-key": String.raw`
+ const a = <li key={~row-$\{Math.random()}~} />;
+ const a = <li key={String(Math.random())} />;
+ const a = <li key={item.id ?? crypto.randomUUID()} />;
+ JS rows.map((row) => <li key={Math.random()}>{row}</li>);
- const key = { id: crypto.randomUUID() };
- const a = <li key={uuidv5(item.name, NAMESPACE)} />;
- const a = <li key={item.id} onClick={() => add(crypto.randomUUID())} />;`,
  "reactdom-render": String.raw`
+ import ReactDOM, { render } from "react-dom";
+ ReactDOM\n  .render(<App />, el);
+ import * as RD from "react-dom";\nRD.render(<App />, el);
+ const { render } = require("react-dom");
- import { createRoot } from "react-dom/client";\nconst root = createRoot(el);\nroot.render(<App />);
- import { render } from "@testing-library/react";`,
  "function-default-props": String.raw`
+ const B = () => <a />; B.defaultProps = { a: 1 };
+ (B as any).defaultProps = { a: 1 };
+ class A extends Component {}\nA.propTypes = {};
- class A extends Component {}\nA.defaultProps = { a: 1 };`,
  "string-ref": String.raw`
+ const a = <div ref={"box"} />;
- const ref = "main";
- const a = <div ref={box} />;`,
  "use-uncached-promise": String.raw`
+ use(Promise.all([fetch("/a")]));
+ use<User>(fetch("/a"));
+ use(load(id()).then(read));
- app.use(fetch());
- const user = use(userPromise);`,
  "state-copy-of-prop": String.raw`
+ useState<Array<string>>(props.value);
+ function A({ value }: P) { const [a, setA] = useState(value); return a; }
+ const A = ({ open: shown = false }: P) => { const [a] = useState(() => shown); return a; };
- useState(props.initialValue);
- function A({ defaultOpen }: P) { const [a] = useState(defaultOpen); return a; }
- function A({ name: initialName }: P) { const [a] = useState(initialName); return a; }
- function A({ value }: P) { const [a, setA] = useState(value); useEffect(() => setA(value), [value]); return a; }
+ function A({ value }: P) { const [a, setA] = useState(value); return <b onClick={() => setA(1)}>{value}</b>; }
- function A({ value }: P) { const [a, setA] = useState(value); if (value !== a) setA(value); return a; }
- function A({ value }: P) { return value; }\nfunction useDraft(value: string) { return useState(value); }`,
  "query-client-in-component": String.raw`
+ function App() { const client = new QueryClient(); return <a />; }
+ export const App = () => { const client = new QueryClient(); return <a />; };
- const client = new QueryClient();\nfunction App() { return <a />; }
- export function getRouter() { const client = new QueryClient(); return client; }
- function App() { const ref = useRef(null); ref.current ??= new QueryClient(); return <a />; }
- function App() { const [client] = useState(() => new QueryClient()); return <a />; }`,
  "forward-ref": "+ forwardRef<ElementRef<typeof P>, ComponentPropsWithoutRef<typeof P>>(A);",
  "manual-memo": String.raw`
+ useCallback<(a: string) => void>(save, []);
+ memo<Props>(function A() {});
- useMemoryStatus();`,
  "context-provider": String.raw`
+ const a = <themeContext.Provider value={1} />;
+ const a = <ctx.Theme.Provider value={1} />;
- import { Toast } from "@base-ui/react/toast";\nconst a = <Toast.Provider><A /></Toast.Provider>;`,
  "use-form-state": String.raw`
+ import { useFormState } from "react-dom";
- import { useFormState } from "react-hook-form";\nuseFormState({ control });`,
  "fc-annotation": String.raw`
+ const A: FC = () => null;
- interface Item { icon: FC<IconProps> }`,
  "test-utils-act": String.raw`
+ import { act } from "react-dom/test-utils";
- import { act } from "react";`,
};

test.each(Object.entries(CASES))("R1: %s finds the forms in use only", (rule, cases) => {
  for (const line of cases.trim().split("\n")) {
    const js = line.startsWith("+ JS ");
    const text = line
      .slice(js ? 5 : 2)
      .replaceAll("\\n", "\n")
      .replaceAll("~", "`")
      .replace("\\{", "{");
    const { out } = run(SCAN, { "package.json": APP, [js ? "src/a.js" : "src/a.tsx"]: text });
    const found = rulesIn(out);
    // Beside the violation another rule may speak; correct code is silent.
    const expected = line.startsWith("+") ? [rule] : [];
    expect([line, expected.length > 0 ? found.filter((id) => id === rule) : found]).toEqual([
      line,
      expected,
    ]);
  }
});

test("R1: test files and stories may make a client per test and clone elements", () => {
  const text = "function A() { const c = new QueryClient(); return cloneElement(a); }";
  for (const name of ["src/a.test.tsx", "src/a.stories.tsx", "tests/a.tsx"])
    expect(rulesIn(run(SCAN, { "package.json": APP, [name]: text }).out)).toEqual([]);
  expect(rulesIn(run(SCAN, { "package.json": APP, "src/a.tsx": text }).out)).toHaveLength(2);
});

test("R2: text hides no finding after it and holds none", async () => {
  const bad = "<li key={Math.random()} />";
  const texts = [
    "const a = <code>src/**</code>;",
    "const a = <p>https://a.b don't</p>;",
    "const a = /[/*]/;",
    "const a = /https?:\\/\\//;",
    "const a = `${b ? `//` : ''}/*`;",
    "const a = <T,>(b: T) => b;",
    "type F = <T>(b: T) => T;",
    "const a = b < c || d > e;",
    `// ${bad}`,
    `/* ${bad} */`,
    `const a = '${bad}';`,
    `const a = <p title="}">{/* ${bad} */}</p>;`,
  ];
  await fc.assert(
    fc.property(fc.shuffledSubarray(texts, { minLength: 1 }), (before) => {
      const text = `${before.join("\n")}\nconst z = <p>http://c {${bad}}</p>;\n`;
      const { out } = run(SCAN, { "src/a.tsx": text }, ["--no-project"]);
      expect(rulesIn(out)).toEqual(["random-key"]);
      expect(out).toContain(`a.tsx:${before.length + 1} `);
    }),
    { numRuns: 25 },
  );
  expect(rulesIn(run(SCAN, { "src/a.tsx": "const a = <p>{b;" }, ["--no-project"]).out)).toEqual([
    "unread",
  ]);
});

const react = (range: string, types = "^19.3.4") =>
  JSON.stringify({
    peerDependencies: { react: range },
    devDependencies: { "@types/react": types },
  });
const installed = (json: string) => ({ "node_modules/react/package.json": json });
const vite = (config: string, more: Files = {}): Files => ({
  "package.json": APP,
  "vite.config.ts": config,
  ...more,
});
const ALIASES = '{"dependencies":{"react":"npm:react@19.3.1","react-dom":"npm:react-dom@19.3.1"}}';
const PRESET = "export const plugins = [babel({ presets: [reactCompilerPreset()] })];";
const DIRECTIVE = { "src/a.tsx": '"use client";\nexport const a = 1;\n' };

test.each<[string, Files, string[]]>([
  ["a range that allows 19", { "package.json": react("^18.0.0 || ^19.0.0") }, []],
  ["an open range", { "package.json": react(">=18") }, []],
  ["a range below 19", { "package.json": react(">=17 <19", "^18.0.0") }, ["react-major"]],
  ["types of another major", { "package.json": react("^19.0.0", "^18.0.0") }, ["types-major"]],
  ["a catalog", { "package.json": react("catalog:"), ...installed("{}") }, ["react-unread"]],
  [
    "a catalog, installed",
    { "package.json": react("catalog:", "^18.3.0"), ...installed('{"version":"18.3.1"}') },
    ["react-major"],
  ],
  ["aliases", { "package.json": ALIASES }, []],
  ["no package.json", {}, ["no-package"]],
  ["a compiler in a comment", vite("// reactCompilerPreset()"), ["compiler-wiring"]],
  [
    "a compiler that is only imported",
    vite('import { reactCompilerPreset } from "@vitejs/plugin-react";'),
    ["compiler-wiring"],
  ],
  [
    "a compiler in an imported file",
    vite('import { plugins } from "./config/plugins.ts";', { "config/plugins.ts": PRESET }),
    [],
  ],
  ["a directive in an app", { "package.json": APP, ...DIRECTIVE }, ["use-client-directive"]],
  [
    "a directive in every file is one habit",
    { "package.json": APP, ...DIRECTIVE, "src/b.tsx": '"use client";\nexport const b = 1;\n' },
    ["use-client-directive"],
  ],
  ["a directive in a library", { "package.json": react(">=18"), ...DIRECTIVE }, []],
])("R3: %s", (_, files, rules) => {
  expect(rulesIn(run(SCAN, files).out)).toEqual(rules);
});

test("R4: input that cannot be read is exit 2 with a message", () => {
  const rule = { id: "a", severity: "error", scope: "al", pattern: "x", message: "m" };
  const rules = { "rules.json": JSON.stringify({ rules: [rule] }) };
  const done = run(SCAN, rules, ["--rules", join(scratch, `p${counter + 1}`, "rules.json")]);
  expect([done.code, done.err]).toEqual([2, "react-scan: rule a: scope must be tsx or all\n"]);
  expect(run(SCAN, {}, ["--root", join(scratch, "none"), scratch]).code).toBe(2);
});

const BABEL: Files = {
  "package.json": "{}",
  "node_modules/babel-plugin-react-compiler/package.json": '{"main":"index.js"}',
  "node_modules/babel-plugin-react-compiler/index.js": "",
  "node_modules/@babel/core/package.json": '{"main":"index.js"}',
  "node_modules/@babel/core/index.js": `exports.transformAsync = async (code, options) => {
    const { node, events } = JSON.parse(code);
    for (const plugin of options.plugins)
      if (typeof plugin === "function") plugin().visitor.Program({ node });
      else for (const event of events) plugin[1].logger.logEvent("", event);
  };`,
};
const jsx = { type: "JSXElement" };
const hook = { type: "CallExpression", callee: { type: "Identifier", name: "useRef" } };
const at = { start: 5, end: 50, loc: { start: { line: 3 } } };
const fnLoc = { start: { index: 5, line: 3 }, end: { index: 50, line: 4 } };
/** `const name = () => body`, or a default export for "", and the event the compiler sends for it. */
function source(name: string, body: unknown, kind?: string, optOut = false): string {
  const value = { type: "ArrowFunctionExpression", ...at, body };
  const holder = { type: "VariableDeclarator", id: { type: "Identifier", name }, init: value };
  const directives = optOut ? [{ type: "Directive", value: { value: "use no memo" } }] : [];
  const top = name === "" ? { type: "ExportDefaultDeclaration", declaration: value } : holder;
  const events = kind === undefined ? [] : [{ kind, fnLoc }];
  return JSON.stringify({ node: { type: "Program", body: [top], directives }, events });
}
const NONE = source("none", {});

test.each<[string, string, number, string]>([
  ["a file that does not parse", "export function A( {", 2, ""],
  ["a compiled component", source("A", jsx, "CompileSuccess"), 0, ""],
  [
    "a file that opted out",
    source("A", jsx, "CompileSuccess", true),
    1,
    "A: skipped: the file has",
  ],
  [
    "a function that opted out",
    source("A", jsx, "CompileSkip"),
    1,
    "A: skipped: has the directive",
  ],
  ["an anonymous default export", source("", jsx), 1, "default: skipped"],
  ["a hook in a function not seen", source("render", hook), 1, "render: skipped"],
  ["a render prop", source("loadFailed", jsx), 0, ""],
])("R5: %s", (_, text, code, start) => {
  const done = run(REPORT, { ...BABEL, "src/keep.ts": NONE, "src/a.tsx": text });
  expect(done.code).toBe(code);
  expect(done.out.slice(0, 12 + start.length)).toBe(start && `src/a.tsx:3 ${start}`);
});

test("R5: .mts and .mjs files are read", () => {
  for (const name of ["src/useA.mts", "src/useA.mjs"])
    expect(run(REPORT, { ...BABEL, "src/keep.ts": NONE, [name]: source("useA", hook) }).code).toBe(
      1,
    );
});

test("R6: a path from the workspace root is judged by its own package", () => {
  const json = JSON.stringify;
  const memo =
    'import { useMemo } from "react";\nexport const useA = () => useMemo(() => 1, []);\n';
  const files = {
    "package.json": json({ workspaces: ["packages/*"], catalog: { react: "^18.3.0" } }),
    "packages/web/package.json": APP,
    "packages/web/src/package.json": '{ "type": "module" }',
    "packages/web/src/a.ts": memo,
    "packages/old/package.json": json({ dependencies: { react: "catalog:" } }),
    "packages/old/src/a.ts": memo,
    "packages/bare/package.json": '{ "name": "bare" }',
    "packages/bare/src/a.ts": memo,
    "packages/api/package.json": '{ "name": "api" }',
    "packages/api/src/a.ts": "export {};\n",
  };
  const { out: whole } = run(SCAN, files, ["src"]);
  expect(rulesIn(whole)).toEqual(["no-react"]);
  const root = join(scratch, `p${counter}`);
  const scan = (...args: string[]): string[] => {
    const { stdout } = spawnSync(process.execPath, [SCAN, ...args], {
      cwd: root,
      encoding: "utf8",
    });
    return [...stdout.matchAll(/^(\S+) (?:error|warning) ([\w-]+): /gm)].map(
      ([, file, rule]) => `${file} ${rule}`,
    );
  };
  const web = "packages/web/src/a.ts:2 manual-memo";
  const old = "packages/old/package.json react-major";
  const bare = "packages/bare/package.json no-react";
  expect(scan("packages/web/src")).toEqual([web]);
  expect(scan("packages/old/src")).toEqual([old]);
  expect(scan("packages/api/src")).toEqual(["packages/api/package.json no-react"]);
  // Of several packages the one that neither names nor imports React is passed over.
  expect(scan("packages")).toEqual([bare, old, web]);
  expect(scan("packages/web/src", "--root", ".")).toEqual(["package.json no-react"]);
});

test("R3: the version behind catalog:, also with pnpm", () => {
  const rules = (files: Files): string[] => rulesIn(run(SCAN, files).out);
  const pkg = (more: object = {}): Files => ({
    "package.json": JSON.stringify({ dependencies: { react: "catalog:" }, ...more }),
  });
  const yaml = (version: string): Files => ({
    "pnpm-workspace.yaml": `catalog: { react: ${version} }`,
  });
  expect(rules({ ...pkg(), ...yaml("^18.3.0") })).toEqual(["react-major"]);
  expect(rules({ ...pkg(), ...yaml("^19.3.1") })).toEqual([]);
  expect(rules(pkg({ workspaces: { catalog: { react: "18.3.0" } } }))).toEqual(["react-major"]);
  expect(rules(pkg())).toEqual(["react-unread"]);
  expect(run(SCAN, { ...pkg(), "pnpm-workspace.yaml": "a: [" }).code).toBe(2);
});
