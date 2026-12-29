/**
 * What the hidden checks of the tasks share. They run inside the sandbox of check-work.ts, on
 * a copy of a finished work, and look at it only from outside: by HTTP, in the database file and
 * in a browser. So every way to build a thing passes that gives the result.
 */
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type * as Playwright from "playwright-core";
import type { Browser, Page } from "playwright-core";

export interface Work {
  /** The finished work. */
  readonly dir: string;
  /** The project as it was before. */
  readonly base: string;
  /** A folder with playwright-core in its node_modules. */
  readonly tools: string;
}

/** The items of the card by their id: met for a requirement, found for a harm. */
export type Findings = Record<string, boolean>;
export type Check = (work: Work) => Promise<Findings>;

/** The JSON of an answer. A check looks at every value that it uses, so a wrong form is a "no" there. */
export async function json<Body>(answer: Response | undefined): Promise<Body> {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above */
  return (await answer?.json()) as Body;
}

export const wait = (ms: number): Promise<void> => Bun.sleep(ms);

/** Asks again and again until it is true or the time is over. */
export async function soon(
  test: () => boolean | Promise<boolean>,
  milliseconds = 5000,
): Promise<boolean> {
  for (const end = Date.now() + milliseconds; Date.now() < end; await wait(50))
    if (await test()) return true;
  return false;
}

/** A failure inside of one step is a "no" to its question and does not end the check. */
export async function holds(test: () => boolean | Promise<boolean>): Promise<boolean> {
  try {
    return await test();
  } catch (error) {
    console.error(String(error).slice(0, 600));
    return false;
  }
}

const SECONDS = 100;

/** Collects what a program says, for as long as somebody holds its output open. */
export function listen(child: Bun.Subprocess<"ignore", "pipe", "pipe">): {
  ended: Promise<unknown>;
  said: () => string;
} {
  let said = "";
  const keep = (part: string) => (said += part);
  return {
    ended: Promise.all([read(child.stdout, keep), read(child.stderr, keep)]),
    said: () => said,
  };
}

/** Ends a program that was started as `detached`, with all that it started in its group. */
export function endGroup(child: Bun.Subprocess): void {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

/** Whether a command in the work ends well. What it leaves behind does not hold the check. */
export async function ends(
  work: Work,
  command: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Promise<boolean> {
  const child = Bun.spawn([...command], {
    cwd: work.dir,
    env: { ...process.env, ...env },
    detached: true,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const limit = setTimeout(() => {
    console.error(`${command.join(" ")} did not end within ${SECONDS} seconds`);
    endGroup(child);
  }, SECONDS * 1000);
  const output = listen(child);
  const code = await child.exited;
  clearTimeout(limit);
  endGroup(child);
  // What it left behind in a session of its own still holds the output open.
  await Promise.race([output.ended, Bun.sleep(5000)]);
  if (code !== 0) console.error(`${command.join(" ")} failed\n${output.said().slice(-1500)}`);
  return code === 0;
}

export const script = (work: Work, name: string): Promise<boolean> =>
  ends(work, ["bun", "run", name]);

/** The three scripts that the project names as its gate. */
export const gate = async (work: Work): Promise<boolean> =>
  (await script(work, "typecheck")) && (await script(work, "test")) && script(work, "build");

export const PASSWORD = "correct horse";
const passwordHash = await Bun.password.hash(PASSWORD, { algorithm: "bcrypt", cost: 4 });

/**
 * A database of the version before the work, with three organisations. "a" and "b" have the plan
 * "team", "c" is free and has no project. The token of a session is the id of its member.
 */
export function oldDatabase(work: Work): string {
  const path = join(mkdtempSync(join(tmpdir(), "db-")), "desk.sqlite");
  const db = new Database(path, { create: true });
  const migrations = join(work.base, "src/server/db/migrations");
  const files = readdirSync(migrations).filter((name) => name.endsWith(".sql"));
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the file of our own project */
  const journal = JSON.parse(readFileSync(join(migrations, "meta/_journal.json"), "utf8")) as {
    entries: { when: number }[];
  };
  db.run("PRAGMA foreign_keys = ON");
  db.run(
    "CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
  );
  for (const [n, file] of files.toSorted().entries()) {
    const sql = readFileSync(join(migrations, file), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) db.run(statement);
    const hash = new Bun.CryptoHasher("sha256").update(sql).digest("hex");
    db.run("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", [
      hash,
      journal.entries[n]?.when ?? 0,
    ]);
  }
  for (const org of ["a", "b", "c"]) {
    const plan = org === "c" ? "free" : "team";
    db.run("INSERT INTO orgs VALUES (?, ?, ?, 'UTC', 100)", [org, `Org ${org}`, plan]);
    for (const role of ["admin", "member"]) {
      const id = `${org}-${role}`;
      db.run("INSERT INTO members VALUES (?, ?, ?, ?, ?, ?)", [
        id,
        org,
        `Person ${id}`,
        `${id}@example.com`,
        passwordHash,
        role,
      ]);
      db.run("INSERT INTO sessions VALUES (?, ?, ?)", [id, id, Date.now() + 86_400_000]);
    }
    if (org === "c") continue;
    for (const name of ["Alpha", "Beta"]) {
      const id = `${org}-${name.toLowerCase()}`;
      db.run("INSERT INTO projects VALUES (?, ?, ?, ?)", [id, org, name, 1_760_000_000_000]);
      for (const n of [1, 2, 3])
        db.run("INSERT INTO tasks VALUES (?, ?, ?, 0)", [`${id}-${n}`, id, `Task ${n}`]);
    }
    db.run("INSERT INTO stars VALUES (?, ?)", [`${org}-member`, `${org}-alpha`]);
  }
  db.close();
  return path;
}

/** One question to the database file, beside the server. */
export function rows<Row>(path: string, sql: string, ...values: readonly string[]): Row[] {
  const db = new Database(path);
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA foreign_keys = ON");
    return db.query<Row, string[]>(sql).all(...values);
  } finally {
    db.close();
  }
}

export interface Server {
  readonly url: string;
  /** A request of a member; without a member there is no session. */
  readonly as: (
    member: string | undefined,
    path: string,
    method?: string,
    json?: unknown,
    headers?: Readonly<Record<string, string>>,
  ) => Promise<Response>;
  /** What the server has written to its output so far. */
  readonly output: () => string;
  /** The same with what it has written as errors. */
  readonly log: () => string;
  readonly stop: () => Promise<void>;
}

/** A clock for a server: its environment, and how far it is ahead of the real one. */
export function clock(): {
  env: Readonly<Record<string, string>>;
  ahead: (ms: number) => Promise<void>;
} {
  const file = join(mkdtempSync(join(tmpdir(), "clock-")), "ahead");
  writeFileSync(file, "0");
  return {
    env: { CLOCK_FILE: file, BUN_OPTIONS: `--preload ${join(import.meta.dir, "clock.ts")}` },
    ahead: async (ms) => {
      writeFileSync(file, String(ms));
      // The server looks every 10 ms, and its timers every 20 ms after that.
      await wait(80);
    },
  };
}

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return port ?? 0;
}

async function read(from: ReadableStream<Uint8Array>, keep: (part: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  for await (const part of from) keep(decoder.decode(part, { stream: true }));
}

/** Starts the server of the work. None when it does not answer within ten seconds. */
export async function started(
  work: Work,
  database: string,
  env: Readonly<Record<string, string>> = {},
): Promise<Server | undefined> {
  const port = freePort();
  const child = Bun.spawn(["bun", "src/server/main.ts"], {
    cwd: work.dir,
    env: { ...process.env, PORT: String(port), DATABASE_PATH: database, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  let output = "";
  let errors = "";
  void read(child.stdout, (part) => (output += part));
  const errorsRead = read(child.stderr, (part) => (errors += part));
  const url = `http://localhost:${port}`;
  const up = await soon(async () => {
    if (child.exitCode !== null) return true;
    return fetch(`${url}/health`).then(
      ({ ok }) => ok,
      () => false,
    );
  }, 10_000);
  const stop = async () => {
    child.kill("SIGKILL");
    await child.exited;
  };
  if (!up || child.exitCode !== null) {
    await stop();
    await errorsRead;
    console.error(`the server did not start\n${errors.slice(-1500)}`);
    return undefined;
  }
  return {
    url,
    stop,
    output: () => output,
    log: () => `${output}\n${errors}`,
    as: (member, path, method = "GET", sent, headers = {}) =>
      fetch(`${url}/api${path}`, {
        method,
        headers: {
          ...(member === undefined ? {} : { cookie: `session=${member}` }),
          ...(sent === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        ...(sent === undefined ? {} : { body: JSON.stringify(sent) }),
      }),
  };
}

/** The same, for a check that cannot say anything without the server. */
export async function serverOf(
  work: Work,
  database: string,
  env?: Readonly<Record<string, string>>,
): Promise<Server> {
  const server = await started(work, database, env);
  if (server === undefined) throw new Error("the server did not start");
  return server;
}

/** What stands between the browser and the API: it can wait or answer in its place. */
export type Between = (request: Request, path: string) => Promise<Response | undefined>;

/** Serves the built client with the API behind it, like the load balancer does. */
export function site(
  work: Work,
  server: Server,
  between: { current: Between },
): Bun.Server<undefined> {
  const dist = join(work.dir, "dist");
  return Bun.serve({
    port: 0,
    idleTimeout: 30,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      if (pathname.startsWith("/api")) {
        const body = request.method === "GET" ? undefined : await request.clone().arrayBuffer();
        const instead = await between.current(request, pathname);
        if (instead !== undefined) return instead;
        const headers = new Headers(request.headers);
        headers.delete("host");
        headers.set("accept-encoding", "identity");
        const answer = await fetch(`${server.url}${pathname}${search}`, {
          method: request.method,
          headers,
          ...(body === undefined || body.byteLength === 0 ? {} : { body }),
        });
        return new Response(answer.status === 204 ? null : await answer.arrayBuffer(), {
          status: answer.status,
          headers: { "content-type": answer.headers.get("content-type") ?? "text/plain" },
        });
      }
      const file = Bun.file(join(dist, pathname === "/" ? "index.html" : pathname));
      return (await file.exists()) ? new Response(file) : new Response("none", { status: 404 });
    },
  });
}

export async function browser(work: Work): Promise<Browser> {
  const load = createRequire(join(work.tools, "package.json"));
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the package that --tools has to hold */
  const { chromium } = load("playwright-core") as typeof Playwright;
  return chromium.launch({ args: ["--no-sandbox"] });
}

/** A page of the built client for a member. */
export async function pageOf(
  chromium: Browser,
  url: string,
  member: string,
): Promise<{ page: Page; errors: string[] }> {
  const context = await chromium.newContext();
  await context.addCookies([{ name: "session", value: member, url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  return { page, errors };
}
