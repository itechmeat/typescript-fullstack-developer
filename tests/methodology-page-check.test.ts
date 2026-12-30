/**
 * Laws of scripts/methodology/page-check.ts.
 *
 *   P1  An address fits every query when it names none, and only when each parameter it names is there.
 *   P2  A text is found whatever its case and white space, and a number never inside a longer one.
 *   P3  The answers are given in their order, each one as often as its `times` says.
 *   P4  A wrong plan is refused with the name of the field, and the example in the error is right.
 *   P5  Without a plan, a check or a browser that starts, and for an address that does not load, the
 *       exit code is 2 and nothing is on stdout. What does not load later is a failed step.
 *   P6  A right page passes. Each seeded fault of it is found, and by the step that asks for it.
 *   P7  A control that a person could not use ends the run with its reason, and so does a page that hangs.
 *   P8  Errors, uncaught errors and failed requests are listed, also when every step is ok.
 *   P9  No password field, cookie or header is printed, and a long text or list is cut and says so.
 *   P10 No process and no file is left behind, also not in the home of the user and after a signal, and no
 *       download is saved.
 *   P11 A write that no answer covers does not reach a server, and its step names it. With
 *       --allow-writes it does.
 *   P12 No dialog holds the run. Each is accepted and listed.
 *   P13 A browser is first started with its own sandbox.
 *
 * P6 to P12 need a browser. Without one they are skipped, and their names say so. With
 * SANDBOX_REQUIRED=1, as in the pipeline, they fail there instead.
 */
import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as PageCheck from "../scripts/methodology/page-check.ts";

const SKILL = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(SKILL, "scripts/methodology/page-check.ts");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is computed, so that a copy with a seeded fault can be tested; the type is the one of the same file.
const { fits, pick, readPlan, shows } = (await import(SCRIPT)) as typeof PageCheck;

const scratch = mkdtempSync(join(tmpdir(), "page-check-laws-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let made = 0;
function folder(files: Readonly<Record<string, string>> = {}): string {
  const root = join(scratch, `f${++made}`);
  mkdirSync(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** Runs a plan. The folder for temporary files is its own, so that what is left in it is seen. */
async function check(plan: unknown, args: readonly string[], env = {}): Promise<Ran> {
  const own = folder();
  const child = Bun.spawn([process.execPath, SCRIPT, "-", ...args], {
    stdin: Buffer.from(typeof plan === "string" ? plan : JSON.stringify(plan)),
    env: { ...process.env, TMPDIR: own, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(readdirSync(own)).toEqual([]);
  return { code, out, err };
}

// --- without a browser ---------------------------------------------------------------------------

const word = fc.stringMatching(/^[a-z]{1,8}$/);
const query = fc.dictionary(word, word, { maxKeys: 4 });
const address = (path: string, params: Readonly<Record<string, string>>) =>
  `/api/${path}?${new URLSearchParams(params).toString()}`;

test("P1 a query fits when each named parameter has its value, and no query fits all", async () => {
  await fc.assert(
    fc.property(word, query, query, word, (path, named, more, other) => {
      const sent = `http://a.test${address(path, { ...more, ...named })}`;
      expect(fits(`/api/${path}`, sent)).toBe(true);
      expect(fits(address(path, named), sent)).toBe(true);
      expect(fits(`http://a.test/api/${path}`, sent)).toBe(true);
      expect(fits(`http://b.test/api/${path}`, sent)).toBe(false);
      expect(fits(`/api/${path}x`, sent)).toBe(false);
      for (const name of Object.keys(named))
        expect(fits(address(path, { ...named, [name]: `${named[name]}${other}` }), sent)).toBe(
          false,
        );
      expect(fits(address(path, { UPPER: other }), sent)).toBe(false);
    }),
  );
  expect(fits("/#/a", "http://a.test/#/b")).toBe(false);
  expect(fits("/", "about:blank")).toBe(false);
});

test("P2 a text is found without case and white space, a number only as a whole", async () => {
  await fc.assert(
    fc.property(word, word, fc.nat(999), fc.integer({ min: 1, max: 9 }), (a, b, count, digit) => {
      const page = `start\n${a}  ${b.toUpperCase()}\n${count} items`;
      expect(shows(page, `${a.toUpperCase()} ${b}`)).toBe(true);
      expect(shows(page, `${count} items`)).toBe(true);
      expect(shows(`${digit}${count} items`, `${count} items`)).toBe(false);
      expect(shows(`page ${count}${digit}`, `page ${count}`)).toBe(false);
      for (const mark of [",", "."]) {
        expect(shows(`${digit}${mark}${count} items`, `${count} items`)).toBe(false);
        expect(shows(`page ${count}${mark}${digit}`, `page ${count}`)).toBe(false);
        expect(shows(`page ${count}${mark} ${digit}`, `page ${count}`)).toBe(true);
      }
      expect(shows(page, `${a}.${b}`)).toBe(false);
    }),
  );
});

test("P3 the answers come in their order, each as often as it says", async () => {
  await fc.assert(
    fc.property(fc.array(fc.integer({ min: 1, max: 4 }), { maxLength: 5 }), (times) => {
      const answers = times.map((n) => ({ url: "/api/a", times: n }));
      const used = answers.map(() => 0);
      const given = Array.from({ length: times.reduce((sum, n) => sum + n, 0) + 1 }, () => {
        const index = pick(answers, used, { method: "GET", address: "http://a.test/api/a" });
        if (index >= 0) used[index] = (used[index] ?? 0) + 1;
        return index;
      });
      const inOrder = times.flatMap((n, index) => Array.from({ length: n }, () => index));
      expect(given).toEqual([...inOrder, -1]);
    }),
  );
  const post = { method: "POST", address: "http://a.test/a" };
  expect(pick([{ url: "/a", method: "GET" }, { url: "/a" }], [0, 0], post)).toBe(1);
});

const OPEN = { open: "/" };
const SEES = { sees: "x" };

test("P4 a wrong plan is refused with its field, and the example of the error is right", () => {
  const refused = (plan: unknown): string => {
    try {
      readPlan(typeof plan === "string" ? plan : JSON.stringify(plan));
    } catch (error) {
      return String(error);
    }
    return "accepted";
  };
  const example = (error: string): unknown => JSON.parse(error.split("for example ")[1] ?? "");
  const steps: readonly (readonly [string, unknown])[] = [
    ["steps[1].goto", { goto: "/" }],
    ["steps[1].open", { open: "books" }],
    ["steps[1].open", { open: "http://a.test/" }],
    ["steps[1].at", { at: "//a.test" }],
    ["steps[1].open", { open: "//a/x" }],
    ["steps[1].open", { open: "//b/x" }],
    ["steps[1].open", { open: "/\\a.test/" }],
    ["steps[1].open", { open: "/\t/a.test/" }],
    ["steps[1].asked", { asked: "api" }],
    ["steps[1].notAsked", { notAsked: 1 }],
    ["steps[1].type", { type: "woolf" }],
    ["steps[1].type", { type: {} }],
    ["steps[1].type", { type: { Search: 1 } }],
    ["steps[1].click", { click: " " }],
    ["steps[1].sees", { sees: "" }],
    ["steps[1].not", { not: null }],
    ["steps[1].press", { press: "Return" }],
    ["steps[1].reload", { reload: false }],
    ["steps[1].wait", { wait: "300" }],
    ["steps[1] needs exactly one key", { click: "a", sees: "b" }],
    ["steps[1] needs exactly one key", {}],
    ["steps[1] has to be an object", "reload"],
    ["steps[1].toString", { toString: "a" }],
  ];
  for (const [field, step] of steps) {
    const error = refused({ steps: [OPEN, step, SEES] });
    expect(error).toContain(field);
    expect(refused({ steps: [OPEN, example(error), SEES] })).toBe("accepted");
  }
  const answers: readonly (readonly [string, unknown])[] = [
    ["answers[0].url", { json: [] }],
    ["answers[0].url", { url: "api" }],
    ["answers[0].body", { url: "/a", body: "" }],
    ["answers[0].method", { url: "/a", method: "post" }],
    ["answers[0].status", { url: "/a", status: "500" }],
    ["answers[0].status", { url: "/a", status: 99 }],
    ["answers[0].text", { url: "/a", text: {} }],
    ["answers[0].delay", { url: "/a", delay: -1 }],
    ["answers[0].fail", { url: "/a", fail: "yes" }],
    ["answers[0].times", { url: "/a", times: 0 }],
    ["answers[0] needs only one", { url: "/a", json: 1, text: "a" }],
  ];
  for (const [field, answer] of answers) {
    const error = refused({ answers: [answer], steps: [OPEN, SEES] });
    expect(error).toContain(field);
    expect(refused({ answers: [example(error)], steps: [OPEN, SEES] })).toBe("accepted");
  }
  const plans: readonly (readonly [string, unknown])[] = [
    ["it is not JSON", "{ steps: [] }"],
    ["it has to be an object", [OPEN, SEES]],
    ["it.answer", { answer: [], steps: [OPEN, SEES] }],
  ];
  for (const [field, plan] of plans) {
    const error = refused(plan);
    expect(error).toContain(field);
    expect(refused(example(error))).toBe("accepted");
  }
  expect(refused({ steps: [SEES] })).toContain('steps[0] has to be "open"');
  expect(refused({ answers: {}, steps: [OPEN, SEES] })).toContain("it.answers has to be a list");
});

const SITE = folder({ "index.html": "<!doctype html><h1>Hello</h1>" });

test("P5 a run that proves nothing is an input error", async () => {
  const broken = join(folder({ browser: "#!/bin/sh\nexit 1\n" }), "browser");
  chmodSync(broken, 0o755);
  const good = { steps: [OPEN, { sees: "Hello" }] };
  const dir = ["--dir", SITE];
  const linked = folder();
  symlinkSync(join(SITE, "index.html"), join(linked, "index.html"));
  const cases: readonly (readonly [string, unknown, readonly string[], object?])[] = [
    ["is not JSON", "", dir],
    ["steps[0]", {}, dir],
    ["steps[0]", { steps: [] }, dir],
    ["has no check", { steps: [OPEN, { click: "a" }, { wait: 1 }] }, dir],
    ["names no file", good, dir, { CHROME_PATH: "/nowhere/chrome" }],
    ["This gets one: bunx playwright install", good, dir, { CHROME_PATH: broken }],
    ["index.html", good, ["--dir", folder()]],
    ["index.html", good, ["--dir", join(scratch, "nowhere")]],
    ["an index.html that lies in it", good, ["--dir", linked]],
    ["either --url or --dir", good, []],
    ["either --url or --dir", good, [...dir, "--url", "http://127.0.0.1"]],
    ["--url needs an address", good, ["--url", "localhost:5173"]],
    ["--url takes no path", good, ["--url", "http://localhost:5173/app"]],
    ["--dir needs a value", good, ["--dir"]],
    ["unknown argument", good, [...dir, "--headed"]],
  ];
  const ran = await Promise.all(cases.map(async ([, plan, args, env]) => check(plan, args, env)));
  for (const [index, { code, out, err }] of ran.entries()) {
    expect(err).toContain(cases[index]?.[0] ?? "?");
    expect({ code, out }).toEqual({ code: 2, out: "" });
  }
  const help = Bun.spawnSync([process.execPath, SCRIPT, "--help"]);
  expect(help.exitCode).toBe(0);
  expect(help.stdout.toString()).toContain("Usage:");
});

test("P13 a browser is first started with its own sandbox", async () => {
  // The name needs quotes in a shell.
  const name = "a user's browser";
  const root = folder({ [name]: '#!/bin/sh\necho "start $*" >> "$0.txt"\nexit 1\n' });
  const browser = join(root, name);
  chmodSync(browser, 0o755);
  const plan = { steps: [OPEN, { sees: "Hello" }] };
  expect((await check(plan, ["--dir", SITE], { CHROME_PATH: browser })).code).toBe(2);
  const starts = readFileSync(`${browser}.txt`, "utf8").trim().split("\n");
  expect(starts[0]).not.toContain("--no-sandbox");
  expect(starts.at(-1)).toContain("--no-sandbox");
});

// --- with a browser ------------------------------------------------------------------------------

const probe = await check({ steps: [OPEN, { sees: "Hello" }] }, ["--dir", SITE]);
const missing = probe.code === 2 ? probe.err.split("\n", 1).join("") : undefined;
const real = (name: string, law: () => Promise<void>) => {
  if (missing === undefined || process.env["SANDBOX_REQUIRED"] === "1") test(name, law);
  else test.skip(`${name} [skipped, ${missing}]`, law);
};

/** Every run starts a browser, so only a few go at the same time: more when most of them wait. */
async function each<Item, Result>(
  items: readonly Item[],
  work: (item: Item) => Promise<Result>,
  most = 3,
) {
  const results: Result[] = [];
  const waiting = [...items.entries()];
  const worker = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift())
      results[next[0]] = await work(next[1]);
  };
  await Promise.all(Array.from({ length: most }, worker));
  return results;
}

/** A small app with a private page and a search. A fault exchanges a part of its program. */
const APP = `
const root = document.querySelector("#root");
const get = async (path) => {
  const answer = await fetch(path);
  if (!answer.ok) throw new Error("status " + answer.status);
  return answer.json();
};
const books = () => {
  root.innerHTML = '<h1>Books</h1><label>Author <input></label><button>Try again</button><p></p><ul></ul>';
  const [field, line, list] = ["input", "p", "ul"].map((name) => root.querySelector(name));
  const load = async () => {
    line.textContent = "Loading";
    list.textContent = "";
    try {
      const rows = await get("/api/books" + (field.value === "" ? "" : "?author=" + field.value));
      line.textContent = rows.length === 0 ? "No books" : rows.length + " books";
      for (const { name } of rows) list.append(Object.assign(document.createElement("li"), { textContent: name }));
    } catch (error) {
      line.textContent = "Could not load" + (error instanceof TypeError ? ": no connection" : "");
    }
  };
  field.oninput = load;
  root.querySelector("button").onclick = load;
  load();
};
const account = () => {
  history.replaceState(null, "", "/sign-in?next=/account");
  root.innerHTML = "<h1>Sign in</h1>";
};
({ "/books": books, "/account": account })[location.pathname]?.();
`;
const PAGE =
  '<!doctype html><title>App</title><div id="root"></div><script src="/app.js"></script>';
function app(from = "", to = ""): string {
  expect(APP.split(from).length > 1 || from === "").toBe(true);
  return folder({ "index.html": PAGE, "app.js": APP.replace(from, to) });
}

const SEARCH = {
  answers: [
    { url: "/api/books?author=woolf", json: [{ name: "The Waves" }], delay: 300 },
    { url: "/api/books", status: 500, times: 1 },
    { url: "/api/books", json: [{ name: "Emma" }, { name: "Ulysses" }] },
  ],
  steps: [
    { open: "/books" },
    { sees: "Could not load" },
    { click: "Try again" },
    { sees: "2 books" },
    { type: { Author: "woolf" } },
    { not: "No books" },
    { sees: "The Waves" },
    { asked: "/api/books?author=woolf" },
  ],
};
/** Each kind of answer, and the state while one is on its way. */
const KINDS = {
  answers: [
    { url: "/api/books?author=slow", json: [], delay: 1500 },
    { url: "/api/books?author=lost", fail: true },
    { url: "/api/books?author=text", text: "[1, 2, 3]" },
    { url: "/api/books", json: [1] },
  ],
  steps: [
    { open: "/books" },
    { sees: "1 books" },
    { type: { Author: "slow" } },
    { wait: 300 },
    { sees: "Loading" },
    { not: "No books" },
    { sees: "No books" },
    { type: { Author: "lost" } },
    { sees: "Could not load: no connection" },
    { type: { Author: "text" } },
    { sees: "3 books" },
  ],
};
const GUARD = {
  steps: [
    { open: "/account" },
    { at: "/sign-in" },
    { sees: "Sign in" },
    { notAsked: "/api/account" },
  ],
};

const ASKS = {
  steps: [
    { open: "/books" },
    { sees: "Could not load" },
    { type: { Author: "woolf" } },
    { asked: "/api/books?author=woolf" },
  ],
};

real("P6 a right page passes and each seeded fault is found by its step", async () => {
  const lost = folder({ "index.html": PAGE });
  const reference = readFileSync(join(SKILL, "references/methodology/page-check.md"), "utf8");
  const shown = /```json\n(.*?)```/s.exec(reference)?.[1] ?? "";
  const cases: readonly (readonly [string, unknown, string, number])[] = [
    ["the plan of the reference", shown, app(), 0],
    ["a right search", SEARCH, app(), 0],
    ["a right guard", GUARD, app(), 0],
    ["each kind of answer", KINDS, app(), 0],
    ['FAILED  4  sees "2 books"', SEARCH, app("rows.length +", "rows.length + 1 +"), 1],
    ['FAILED  6  not "No books"', SEARCH, app('"Loading"', '"No books"'), 1],
    [
      'FAILED  3  click "Try again"',
      SEARCH,
      app("<button>Try again</button>", "<button></button>"),
      1,
    ],
    ['FAILED  4  asked "/api/books?author=woolf"', ASKS, app('"?author="', '"?writer="'), 1],
    [
      'FAILED  4  notAsked "/api/account"',
      GUARD,
      app("history.", "get('/api/account'); history."),
      1,
    ],
    ['FAILED  2  at "/sign-in"', GUARD, app("/sign-in?", "/login?"), 1],
    ["GET /app.js -> 404", GUARD, lost, 1],
  ];
  const ran = await each(cases, async ([, plan, dir]) => check(plan, ["--dir", dir]), 5);
  for (const [index, { code, out, err }] of ran.entries()) {
    const [wanted, , , exit] = cases[index] ?? [];
    expect({ wanted, code, err, out }).toMatchObject({ wanted, code: exit, err: "" });
    if (exit === 1) expect(out).toContain(wanted ?? "");
    if (exit === 0) expect(out).not.toContain("FAILED");
    // The answer 500 of the plan is wanted, so it is no error.
    if (wanted === "a right search") expect(out).toContain("\nno errors\n");
  }
});

real("P5 an address that does not load is an input error, a running server is used", async () => {
  const server = Bun.serve({
    port: 0,
    fetch: () => new Response("<h1>Hello</h1>", { headers: { "content-type": "text/html" } }),
  });
  const plan = { steps: [OPEN, { sees: "Hello" }] };
  const url = server.url.href;
  expect(await check(plan, ["--url", url])).toMatchObject({ code: 0, err: "" });
  await server.stop(true);
  const { code, out, err } = await check(plan, ["--url", url]);
  expect({ code, out }).toEqual({ code: 2, out: "" });
  expect(err).toContain("does not load: net::ERR_CONNECTION_REFUSED");
});

const page = (html: string) =>
  new Response(`<!doctype html>${html}`, { headers: { "content-type": "text/html" } });

real("P5 only the first address that does not load is an input error", async () => {
  const silence = Promise.withResolvers<Response>();
  const server = Bun.serve({
    port: 0,
    fetch: async ({ url }) => (url.endsWith("/hangs") ? silence.promise : page("<h1>Hello</h1>")),
  });
  const [hangs, sees] = [{ open: "/hangs" }, { sees: "Hello" }];
  const [first, later] = await each(
    [
      [hangs, sees],
      [OPEN, sees, hangs],
    ],
    async (steps) => check({ steps }, ["--url", server.url.origin]),
  );
  await server.stop(true);
  expect(first).toMatchObject({ code: 2, out: "" });
  expect(first?.err).toContain("/hangs does not load: nothing came in 10 s");
  expect(later).toMatchObject({ code: 1, err: "" });
  expect(later?.out).toContain('ok      2  sees "Hello"\nFAILED  3  open "/hangs"\n  why: http');
});

const WRITES = `<h1>Writes</h1><output></output>
<button onclick="send('POST', '/api/books')">Add</button>
<button onclick="send('PUT', other + '/api/far')">Far</button>
<button onclick="send('PUT', other + '/api/answered')">Answered</button>
<button onclick="send('GET', other + '/api/read', { 'x-own': '1' })">Read</button>
<button onclick="navigator.sendBeacon('/api/beacon', 'x')">Beacon</button>
<form method="post" action="/api/form"><button>Send</button></form>
<script>
const other = "OTHER";
const send = (method, path, headers) =>
  fetch(path, { method, headers }).then(({ status }) => status, () => "failed")
    .then((text) => { document.querySelector("output").textContent = method + " " + text; });
</script>`;

real("P11 a write without an answer reaches a server only with --allow-writes", async () => {
  const got: string[] = [];
  const far = Bun.serve({
    port: 0,
    fetch({ method, url }) {
      got.push(`${method} ${new URL(url).pathname}`);
      const allow = {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "PUT",
        "access-control-allow-headers": "x-own",
      };
      return new Response("", { headers: allow });
    },
  });
  const near = Bun.serve({
    port: 0,
    fetch({ method, url }) {
      const { pathname } = new URL(url);
      if (pathname.startsWith("/api")) got.push(`${method} ${pathname}`);
      return page(WRITES.replace("OTHER", far.url.origin));
    },
  });
  const args = ["--url", near.url.origin];
  try {
    const answers = [
      { url: "/api/books", method: "POST", status: 201, times: 1 },
      { url: "/api/far", method: "GET" },
    ];
    const steps = [
      OPEN,
      { click: "Add" },
      { sees: "POST 201" },
      { click: "Add" },
      { sees: "POST failed" },
      { click: "Far" },
      { sees: "PUT failed" },
      { click: "Beacon" },
      { click: "Send" },
      { wait: 300 },
      { sees: "Writes" },
    ];
    const kept = await check({ answers, steps }, args);
    expect(kept).toMatchObject({ code: 0, err: "" });
    expect(got).toEqual([]);
    const lines = kept.out.split("\n");
    for (const [step, request] of [
      ["4  click", "POST /api/books"],
      ["6  click", `PUT ${far.url.origin}/api/far`],
      ["8  click", "POST /api/beacon"],
    ] as const) {
      const index = lines.findIndex((line) => line.startsWith(`ok      ${step}`));
      expect(lines[index + 1]).toStartWith(`  not sent: ${request}, no answer`);
    }
    // The browser sends a form a moment after the click, so a later step can be the one that names it.
    expect(kept.out).toContain("  not sent: POST /api/form, no answer");
    expect(lines.filter((line) => line.includes("not sent"))).toHaveLength(4);
    const json = await check({ steps: [OPEN, { click: "Add" }, { sees: "failed" }] }, [
      ...args,
      "--json",
    ]);
    expect(JSON.parse(json.out)).toMatchObject({
      steps: [{ notSent: [] }, { notSent: ["POST /api/books"] }, { notSent: [] }],
    });
    expect(got).toEqual([]);

    // A form without a script loads a page, and its answer comes from the plan as well.
    const thanks = [{ url: "/api/form", method: "POST", text: "Thank you" }];
    const form = [OPEN, { click: "Send" }, { sees: "Thank you" }];
    expect(await check({ answers: thanks, steps: form }, args)).toMatchObject({ code: 0, err: "" });
    expect(got).toEqual([]);
    // Another server gives its permission for a request that only reads by itself.
    const read = await check({ steps: [OPEN, { click: "Read" }, { sees: "GET 200" }] }, args);
    expect(read).toMatchObject({ code: 0, err: "" });
    expect(got.splice(0)).toEqual(["OPTIONS /api/read", "GET /api/read"]);

    const sent = await check(
      {
        answers: [
          { url: "/api/far", method: "GET" },
          { url: "/api/answered", method: "PUT", status: 202 },
        ],
        steps: [
          OPEN,
          { click: "Add" },
          { sees: "POST 200" },
          { click: "Far" },
          { sees: "PUT 200" },
          { click: "Answered" },
          { sees: "PUT 202" },
        ],
      },
      [...args, "--allow-writes"],
    );
    expect(sent).toMatchObject({ code: 0, err: "" });
    expect(sent.out).not.toContain("not sent");
    // The other server is asked for its permission, the script does not give it in its place.
    expect(got).toEqual(["POST /api/books", "OPTIONS /api/far", "PUT /api/far"]);
  } finally {
    await Promise.all([near.stop(true), far.stop(true)]);
  }
});

real("P11 a service worker is no way around it", async () => {
  const got: string[] = [];
  const files: Readonly<Record<string, string>> = {
    "/worker.js": `addEventListener("install", () => skipWaiting());
      addEventListener("activate", (event) => event.waitUntil(clients.claim()));
      addEventListener("fetch", (event) => event.respondWith(fetch(event.request)));`,
    "/": `<!doctype html><output></output><script>
      const say = (text) => { document.querySelector("output").textContent = text; };
      navigator.serviceWorker.register("/worker.js")
        .then(() => navigator.serviceWorker.ready).then(() => say("Ready"));
    </script><button onclick="fetch('/api/a', { method: 'POST' }).catch(() => say('Lost'))">Add</button>`,
  };
  const server = Bun.serve({
    port: 0,
    fetch({ method, url }) {
      const { pathname } = new URL(url);
      if (method === "POST") got.push(pathname);
      const type = pathname === "/" ? "text/html" : "text/javascript";
      return new Response(files[pathname] ?? "", { headers: { "content-type": type } });
    },
  });
  const steps = [OPEN, { sees: "Ready" }, { reload: true }, { click: "Add" }, { sees: "Lost" }];
  const { code, out } = await check({ steps }, ["--url", server.url.origin]);
  await server.stop(true);
  expect({ code, got, out }).toMatchObject({ code: 0, got: [] });
});

real("P12 no dialog holds the run, and each is listed", async () => {
  const dir = folder({
    "index.html": `<h1>Dialogs</h1><output></output>
      <label>Size<select onchange="say(confirm('Change?') ? 'changed' : 'kept')"><option>S<option>M</select></label>
      <button onclick="say(prompt('Name?', 'Ann'))">Ask</button>
      <button onclick="window.addEventListener('beforeunload', (event) => event.preventDefault())">Edit</button>
      <script>
        const say = (text) => { document.querySelector("output").textContent = text; };
        alert("Welcome");
      </script>`,
  });
  const steps = [
    OPEN,
    { type: { Size: "M" } },
    { sees: "changed" },
    { click: "Ask" },
    { sees: "Ann" },
    { click: "Edit" },
    { reload: true },
    { not: "Ann" },
    { click: "Edit" },
    { open: "/two" },
    { at: "/two" },
  ];
  const { code, out, err } = await check({ steps }, ["--dir", dir]);
  expect({ code, err, out }).toMatchObject({ code: 0, err: "" });
  for (const said of ["alert was accepted: Welcome", "confirm was accepted: Change?"])
    expect(out).toContain(said);
  for (const said of ["prompt was accepted: Name?", "beforeunload was accepted"])
    expect(out).toContain(said);
});

const HARD = `<!doctype html><title>Hard</title><h1>Hard page</h1>
<style>.small { position: absolute; width: 1px; height: 1px; overflow: hidden }
.clipped { position: absolute; width: 1px; height: 1px; clip-path: inset(50%) }</style>
<p class="small">For readers only</p><p style="opacity:0">Transparent</p><p hidden>Hidden text</p>
<div style="height:0;overflow:hidden">Collapsed text<div style="position:relative"><p style="position:absolute">Cut text</p></div>
<div style="transform:scale(1)"><p style="position:fixed">Held text</p></div>
<p style="position:fixed;top:0;right:0">Fixed text</p><p style="position:absolute;top:0;right:99px">Lifted text</p></div>
<p>Line one<br>Line two</p><p class="clipped">Clipped text</p>
<div style="content-visibility:hidden">Skipped text</div><div style="content-visibility:auto">Later text</div>
<div style="visibility:hidden"><div style="display:contents">Boxless text<b style="visibility:visible">Shown again</b></div></div>
<div style="opacity:0"><div style="display:contents">Faded text</div></div><div style="display:contents">Loose text</div>
<details><summary>More</summary>Folded text</details><p>13 items</p><part-box></part-box>
<form><label>Email *<input name="email"></label><input name="city" placeholder="Your city">
<label>Kind<select name="kind"><option>One<option>Two<option disabled>Sold out</select></label>
<label>Day<input type="date" name="day"></label><label>Password<input type="password" name="pw"></label>
<label>Locked<input readonly></label><label><input type="checkbox" class="small" name="agree">I agree</label>
<label for="news">Send news</label><p><input type="checkbox" class="clipped" id="news" name="news"></p>
<label for="terms"><a href="#/terms">All the terms</a> accepted</label><p><input type="checkbox" class="clipped" id="terms"></p>
<button>Send</button></form><output></output>
<button disabled>Never</button><button>Twin</button><button>Twin</button>
<button onclick="this.after(confirm('Sure?') ? 'Removed' : 'Kept')">Remove</button>
<button onclick="cover.hidden = false">Cover</button><button onclick="for (;;);">Hang</button>
<button onclick="boom()">Boom</button><button onclick="save()">Save</button>
<a href="#/route">Route</a><a href="#/dead" style="pointer-events:none">Dead</a>
<div id="cover" hidden style="position:fixed;inset:0"></div>
<script>
const say = (text) => { document.querySelector("output").textContent = text; };
document.cookie = "session=COOKIE-SECRET";
document.forms[0].onsubmit = (event) => {
  event.preventDefault();
  const data = new FormData(event.target);
  say(["email", "city", "kind", "day", "agree", "news"].map((name) => data.get(name)).join("|") + "|" + data.get("pw").length);
};
const boom = () => {
  console.error("login %s failed", "form");
  Promise.reject(new Error("lost promise"));
  throw new Error("thrown error");
};
const save = async () => {
  const headers = { "content-type": "application/json", authorization: "Bearer HEADER-SECRET" };
  const answer = await fetch("http://127.0.0.1:9/v1/save", { method: "PUT", headers, credentials: "include" });
  say("saved " + (await answer.json()).id);
};
customElements.define("part-box", class extends HTMLElement {
  connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = "<p>In the shadow</p>"; }
});
</script>`;
const hard = () => folder({ "index.html": HARD });
const onHard = async (...steps: readonly object[]) =>
  check(
    { answers: [{ url: "/v1/save", method: "PUT", json: { id: 7 } }], steps: [OPEN, ...steps] },
    ["--dir", hard()],
  );

real("P6 only what a person sees is visible, and controls work as for a person", async () => {
  const unseen = [
    "For readers only",
    "Transparent",
    "Hidden text",
    "Collapsed text",
    "Cut text",
    "Held text",
    "Folded text",
    "3 items",
    "Clipped text",
    "Skipped text",
    "Boxless text",
    "Faded text",
  ];
  const fields = {
    email: "a@b",
    "your city": "Rome",
    Kind: "two",
    Day: "2026-01-31",
    Password: "TYPED",
  };
  const [seen, form, rest] = await each(
    [
      [
        ...unseen.map((not) => ({ not })),
        { sees: "in the SHADOW" },
        { sees: "Fixed text" },
        { sees: "Lifted text" },
        { sees: "Line one Line two" },
        { sees: "Later text" },
        { sees: "Shown again" },
        { sees: "Loose text" },
        { click: "More" },
        { sees: "Folded text" },
      ],
      [
        { type: fields },
        { type: { email: "c@d" } },
        { click: "I agree" },
        { click: "Send news" },
        { click: "Send" },
        { sees: "c@d|Rome|Two|2026-01-31|on|on|5" },
      ],
      [
        { click: "Remove" },
        { sees: "Removed" },
        { click: "Save" },
        { sees: "saved 7" },
        { asked: "/v1/save" },
        { click: "Route" },
        { at: "/#/route" },
        { open: "/#/two" },
        { at: "/#/two" },
        { reload: true },
        { press: "Tab" },
        { not: "saved 7" },
      ],
    ],
    async (steps) => onHard(...steps),
  );
  for (const ran of [seen, form, rest]) expect(ran).toMatchObject({ code: 0, err: "" });
  expect(rest?.out).toContain("confirm was accepted: Sure?");
});

/** Boxes that cut off. What begins with "Gone" is not to be seen, all the rest is. */
const CLIPS = `<!doctype html><title>Clips</title><style>body { margin: 0; font: 16px/24px sans-serif }
p { margin: 0 } .cut { overflow: hidden } .up { position: absolute }
.row { display: flex; width: 300.4px } .row > * { flex: 0 0 100%; height: 24px }
.moved > * { translate: -100.2% }</style>
<div class="cut row moved"><p>Gone slide one<p>Slide two<p>Gone slide three</div>
<div class="cut row"><div class="row" style="transform:translateX(-100%)"><p>Gone moved one<p>Moved two</div></div>
<div class="row" style="overflow-x:auto"><p>Swipe one<p>Swipe two</div>
<div style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2" class="cut"><p>Clamp one<p>Clamp two<p>Gone clamp three</div>
<p class="cut" style="width:60px;height:24px">Long text that is cut in its middle</p>
<div class="cut" style="height:24.6px"><h2 style="font:inherit;margin:0">Panel title</h2><p>Gone details</p><input value="Gone field"></div>
<div class="cut" style="height:24px"><p>Menu</p><p class="up">Dropped down</p><p style="position:fixed;top:0;right:0">Pinned text</p></div>
<div class="cut" style="height:24px;position:relative"><p>Card</p><p class="up" style="top:30px">Gone badge</p></div>
<div class="cut" style="height:24px;transform:scale(1)"><p>Held</p><p style="position:fixed;top:90px">Gone held</p>
  <dialog>Dialog text</dialog><div popover style="position:absolute;top:400px">Popover text</div></div>
<div style="overflow-x:clip;width:200px;height:24px"><p>Side</p><p>Below the side</p><p style="margin-left:201px">Gone beside</p></div>
<table class="cut"><caption>Caption text</caption><tr><td>Cell text</table>
<fieldset class="cut"><legend>Legend text</legend>Field text</fieldset>
<b class="cut">Inline text</b><div class="cut" style="width:min-content"><b>Twofold</b> <b>word</b></div>
<div class="cut" style="position:relative;height:300px;display:flex;flex-direction:column">
  <div style="overflow:auto;flex:1"><header style="position:sticky;top:0">Sticky header</header>
    <div style="height:900px">First row</div><p>Last row</p>
    <div style="will-change:transform;height:24px"><p class="up">Virtual row</p></div>
    <div style="contain:strict;height:24px"><p class="up">Contained row</p></div>
    <div class="cut" style="height:24px"><p>Far panel</p><p>Gone far details</p></div></div>
  <footer>Frame footer</footer><p style="position:absolute;top:310px">Gone frame text</p></div>
<div class="cut row"><p>Tab one</p><div style="overflow:auto">Gone tab two</div></div>
<script>document.querySelector("dialog").showModal(); document.querySelector("[popover]").showPopover();</script>`;
const CLIPPED = `slide one|slide three|moved one|clamp three|details|field|badge|held|beside|far details|frame text|tab two`;
const WHOLE = `Slide two|Moved two|Swipe one|Swipe two|Clamp one|Clamp two|cut in its middle|Panel title|Menu|Dropped down|Pinned text
Card|Dialog text|Popover text|Side|Below the side|Caption text|Cell text|Legend text|Field text|Inline text|Twofold word|Sticky header
First row|Last row|Virtual row|Contained row|Far panel|Frame footer|Tab one`;

real("P6 text outside of a box that cuts it off is not visible, all that scrolls is", async () => {
  const steps = [
    OPEN,
    ...WHOLE.split(/[|\n]/).map((sees) => ({ sees })),
    ...CLIPPED.split("|").map((name) => ({ not: `Gone ${name}` })),
    { not: "Gone" },
  ];
  const ran = await check({ steps }, ["--dir", folder({ "index.html": CLIPS })]);
  expect(ran).toMatchObject({ code: 0, err: "" });
});

real(
  "P7 what a person could not use, and a page that hangs, end the run with the reason",
  async () => {
    const cases: readonly (readonly [string, readonly object[]])[] = [
      ['"Never" is disabled', [{ click: "Never" }]],
      ['not only one button or link has the name "Twin"', [{ click: "Twin" }]],
      ['nothing has the name "Delete"; there are: "Never"', [{ click: "Delete" }]],
      ['"Locked" is read-only', [{ type: { Locked: "a" } }]],
      ['is covered by <div id="cover"', [{ click: "Cover" }, { click: "Save" }]],
      ['"Kind" has only the options One, Two', [{ type: { Kind: "Three" } }]],
      ['"Kind" has the option "Sold out" disabled', [{ type: { Kind: "Sold out" } }]],
      ['"Dead" does not get the click, it goes to <body>', [{ click: "Dead" }]],
      ['"All the terms accepted" is covered by', [{ click: "All the terms accepted" }]],
      ["the page does not answer", [{ click: "Hang" }]],
    ];
    const work = async (steps: readonly object[]) => onHard(...steps, { sees: "Hard page" });
    const ran = await each(cases, async ([, steps]) => work(steps), 5);
    for (const [index, { code, out }] of ran.entries()) {
      expect(out).toContain(cases[index]?.[0] ?? "?");
      expect(code).toBe(1);
    }
  },
);

real("P8 the errors of the page are listed although every step is ok", async () => {
  const { code, out } = await onHard({ sees: "Hard page" }, { click: "Boom" });
  expect(code).toBe(0);
  for (const error of ["login form failed", "Error: thrown error", "Error: lost promise"])
    expect(out).toContain(error);
  const asset = folder({
    "index.html":
      '<h1>Hello</h1><img src="/a.png"><img src="/out.png"><script>fetch("/api/b")</script>',
  });
  symlinkSync(join(folder({ "out.png": "x" }), "out.png"), join(asset, "out.png"));
  const plan = { answers: [{ url: "/api/c" }], steps: [OPEN, { asked: "/api/b" }, { wait: 100 }] };
  const { out: listed } = await check(plan, ["--dir", asset]);
  for (const line of ["GET /a.png -> 404", "GET /out.png -> 404", "GET /api/b -> 404"])
    expect(listed).toContain(line);
  const json = await check(plan, ["--dir", asset, "--json"]);
  expect(JSON.parse(json.out)).toMatchObject({
    ok: true,
    notTried: 0,
    steps: [{ step: 'open "/"', ok: true }, { ok: true }, { ok: true }],
  });
  const failing = { steps: [OPEN, { at: "/nowhere" }, { sees: "Hello" }] };
  const failed = await check(failing, ["--dir", asset, "--json"]);
  expect(failed.code).toBe(1);
  expect(JSON.parse(failed.out)).toMatchObject({
    ok: false,
    notTried: 1,
    failure: { why: "the page is at another address after 5 s", text: "Hello" },
  });
  expect(failed.out).toContain('"GET /api/b -> 404"');
  expect(failed.out).toContain('"address": "http://127.0.0.1:');
});

real("P9 no secret is printed, and a long text is cut", async () => {
  const typed = { type: { Password: "TYPED-SECRET" } };
  for (const last of [{ sees: "Hard page" }, { at: "/nowhere" }]) {
    const { out } = await onHard(typed, { click: "Save" }, { sees: "saved 7" }, last);
    expect(out).toContain('type "Password"');
    expect(out).not.toMatch(/SECRET/);
  }
  const long = folder({ "index.html": `<p>${"a".repeat(1499)}bc</p>` });
  const { out } = await check({ steps: [OPEN, { not: "abc" }] }, ["--dir", long]);
  expect(out).toContain(`${"a".repeat(1499)}b\n    [cut, 1501 characters]`);
  const many = Array.from({ length: 33 }, (_, index) => `<button>B${index}</button>`).join("");
  const steps = [OPEN, { click: "None" }, { sees: "B1" }];
  const { out: named } = await check({ steps }, ["--dir", folder({ "index.html": many })]);
  expect(named).toContain('"B29", and 3 more');
});

real(
  "P10 a profile that cannot be removed is named and does not change the exit code",
  async () => {
    const closed = folder();
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        chmodSync(closed, 0o500);
        return page("<h1>Hello</h1>");
      },
    });
    const plan = { steps: [OPEN, { sees: "Hello" }] };
    const { code, out, err } = await check(plan, ["--url", server.url.origin], { TMPDIR: closed });
    chmodSync(closed, 0o700);
    await server.stop(true);
    expect({ code, err }).toMatchObject({ code: 0 });
    expect(out).toContain("ok: 2 step(s)");
    expect(err).toContain("page-check-");
  },
);

real("P10 neither the browser nor a page writes to the home of the user", async () => {
  // The browser asks one of the two for the home of the user.
  const user = folder();
  mkdirSync(join(user, "Downloads"));
  const dir = folder({
    "index.html": `<h1>Saves</h1><script>
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["x"]));
      link.download = "saved.txt";
      link.click();
    </script>`,
  });
  const caches = process.platform === "darwin" ? "Library/Caches" : ".cache";
  const { PLAYWRIGHT_BROWSERS_PATH = join(homedir(), caches, "ms-playwright") } = process.env;
  const env = { HOME: user, CFFIXED_USER_HOME: user, PLAYWRIGHT_BROWSERS_PATH };
  const plan = { steps: [OPEN, { sees: "Saves" }, { wait: 700 }] };
  expect((await check(plan, ["--dir", dir], env)).code).toBe(0);
  const left = [...new Bun.Glob("**/*").scanSync({ cwd: user, dot: true })];
  // Bun keeps the translated script in its own cache.
  expect(left.filter((path) => !/^(?:\.bun|Library\/Caches\/bun)\//.test(path))).toEqual([]);
});

real("P10 a signal leaves no process and no profile behind", async () => {
  const signals = [
    ["SIGTERM", 143],
    ["SIGINT", 130],
    ["SIGHUP", 129],
  ] as const;
  await each(signals, async ([signal, code]) => {
    const own = folder({ "plan.json": JSON.stringify({ steps: [OPEN, { wait: 30_000 }, SEES] }) });
    mkdirSync(join(own, "tmp"));
    const args = [SCRIPT, join(own, "plan.json"), "--dir", SITE];
    const env = { ...process.env, TMPDIR: join(own, "tmp") };
    const child = Bun.spawn([process.execPath, ...args], {
      env,
      stdout: "ignore",
      stderr: "ignore",
    });
    const isOurs = `${basename(own)}/tmp/page-check-`;
    const processes = () =>
      Bun.spawnSync(["ps", "-axww", "-o", "command="]).stdout.toString().split(isOurs).length - 1;
    while (processes() === 0 && child.exitCode === null) await Bun.sleep(50);
    child.kill(signal);
    expect(await child.exited).toBe(code);
    // The helpers of the browser end a moment after it.
    for (let round = 0; round < 40 && processes() > 0; round++) await Bun.sleep(50);
    expect([processes(), readdirSync(join(own, "tmp"))]).toEqual([0, []]);
  });
});
