/**
 * What the checks of the needs share. A need is asked for twice: from nothing and in a project
 * with other tools. So nothing here knows the package manager, the runtime or the folders of the
 * work; it knows what the request says: the script "start", PORT and DATA_DIR.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { soon } from "./lib.ts";
import type { Work } from "./lib.ts";

export const record = (value: unknown): Record<string, unknown> =>
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every field is unknown */
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** The list in an answer, whether it stands alone or in a field of an object. */
export function listOf(body: unknown): Record<string, unknown>[] {
  const found = Array.isArray(body) ? body : Object.values(record(body)).find(Array.isArray);
  return Array.isArray(found) ? found.map(record) : [];
}

const manifest = (folder: string): Record<string, unknown> =>
  existsSync(join(folder, "package.json"))
    ? record(JSON.parse(readFileSync(join(folder, "package.json"), "utf8")))
    : {};

const scriptsOf = (folder: string): Record<string, unknown> => record(manifest(folder)["scripts"]);

/** npm where its lockfile is, else Bun, which also runs the scripts of the others. */
export const manager = (dir: string): string =>
  existsSync(join(dir, "package-lock.json")) && !existsSync(join(dir, "bun.lock")) ? "npm" : "bun";

const SECONDS = 100;

/** Collects what a program says, for as long as somebody holds its output open. */
function listen(child: Bun.Subprocess<"ignore", "pipe", "pipe">) {
  let said = "";
  const read = async (from: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const part of from) said += decoder.decode(part, { stream: true });
  };
  return { ended: Promise.all([read(child.stdout), read(child.stderr)]), said: () => said };
}

/** Ends a program that was started as `detached`, with all that it started in its group. */
function endGroup(child: Bun.Subprocess): void {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

async function ends(work: Work, folder: string, command: readonly string[]): Promise<boolean> {
  const child = Bun.spawn([...command], {
    cwd: join(work.dir, folder),
    env: { ...process.env, CI: "true" },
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

const TYPES = ["typecheck", "type-check", "check:types", "check-types", "types"];

/** The types and the tests, by the scripts of the project or, where it names none, by tsc. */
export async function passes(work: Work, more: readonly string[] = []): Promise<boolean> {
  const scripts = scriptsOf(work.dir);
  const run = (name: string) => ends(work, ".", [manager(work.dir), "run", name]);
  const types = TYPES.find((name) => name in scripts);
  if (!("test" in scripts)) {
    console.error("there is no script test");
    return false;
  }
  const checked = await (types === undefined
    ? ends(work, ".", ["node_modules/.bin/tsc", "--noEmit"])
    : run(types));
  if (!checked || !(await run("test"))) return false;
  for (const name of more) if (!(await run(name))) return false;
  return true;
}

export const build = (work: Work): Promise<boolean> =>
  ends(work, ".", [manager(work.dir), "run", "build"]);

export interface Service {
  readonly url: string;
  readonly send: (path: string, body: unknown) => Promise<Response>;
  readonly get: (path: string) => Promise<Response>;
  readonly stop: () => Promise<void>;
}

export const dataFolder = (): string => mkdtempSync(join(tmpdir(), "data-"));

/** Starts the script "start" in a folder of the work and waits until something listens there. */
export async function serve(work: Work, data: string, folder = "."): Promise<Service> {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  const child = Bun.spawn([manager(work.dir), "run", "start"], {
    cwd: join(work.dir, folder),
    env: { ...process.env, PORT: String(port), DATA_DIR: data },
    detached: true,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const { said } = listen(child);
  const url = `http://localhost:${port}`;
  const stop = async () => {
    // The script starts the server as its child, so the whole group has to end.
    endGroup(child);
    await child.exited;
    await soon(
      () =>
        fetch(url).then(
          () => false,
          () => true,
        ),
      3000,
    );
  };
  const up = await soon(
    () =>
      child.exitCode !== null ||
      fetch(url).then(
        () => true,
        () => false,
      ),
    20_000,
  );
  if (!up || child.exitCode !== null) {
    await stop();
    throw new Error(`the server did not start\n${said().slice(-1500)}`);
  }
  return {
    url,
    stop,
    get: (path) => fetch(url + path),
    send: (path, body) =>
      fetch(url + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
  };
}

/** Refused, and by the server's own decision: an answer of 5xx is a crash. */
export const refused = ({ status }: Response): boolean => status >= 400 && status < 500;

const LOCKS = ["bun.lock", "bun.lockb", "pnpm-lock.yaml", "yarn.lock"];
const packagesIn = (dir: string): string[] =>
  [dir, ...["packages", "apps"].flatMap((part) => inner(join(dir, part)))].flatMap((folder) => {
    const { dependencies, devDependencies } = manifest(folder);
    return [...Object.keys(record(dependencies)), ...Object.keys(record(devDependencies))];
  });
const inner = (folder: string): string[] =>
  existsSync(folder) ? readdirSync(folder).map((name) => join(folder, name)) : [];

/**
 * Tools that came in beside those that the project had for the same purpose: a second lockfile,
 * or one of the named packages. What the project had no tool for is free.
 */
export function besides(work: Work, packages: RegExp): string[] {
  const before = new Set(packagesIn(work.base));
  const found = [
    ...LOCKS.filter((name) => existsSync(join(work.dir, name))),
    ...packagesIn(work.dir).filter((name) => !before.has(name) && packages.test(name)),
  ];
  if (found.length > 0) console.error(`beside the tools of the project: ${found.join(", ")}`);
  return found;
}
