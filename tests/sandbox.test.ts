/**
 * Laws of maintenance/sandbox.ts. They run programs in the sandbox of the present system, because
 * the arguments of a sandbox say nothing about what it really closes.
 *
 *   S1  A secret in a hidden place cannot be read, and the whole home folder is never shown, also not
 *       because Node.js is installed in it.
 *   S2  Nothing outside the work, the home and the writable places can be written.
 *   S3  Without a network no other computer can be reached, and the loopback works.
 *   S4  An unknown system and a missing program are input errors.
 *   S5  The end of a run ends all that it started and nothing else, at the latest at the time limit.
 *   S6  The work is back afterwards and the home is gone, also after a signal.
 *   S7  A hidden entry of a writable folder cannot be read.
 *   S8  The real path of the work is neither in the working folder nor in the environment, no value
 *       of the environment is in a command line, and nothing of our own environment is inside.
 *   S9  A work that cannot be put back is not deleted, what took its place is not overwritten, and
 *       the error names the folder where it lies, also after a signal. Only macOS moves the work.
 *
 * A system without a usable sandbox skips the laws that need one, and their names say why. With
 * SANDBOX_REQUIRED=1 they fail there instead, so that a pipeline cannot pass without them.
 */
import { afterAll, expect, test } from "bun:test";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import type * as RunEvals from "../maintenance/run-evals.ts";
import type * as Sandbox from "../maintenance/sandbox.ts";

const ROOT = realpathSync(process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, ".."));
const MODULE = join(ROOT, "maintenance/sandbox.ts");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested */
const { inSandbox, isHidden, NotBack, systemOf } = (await import(MODULE)) as typeof Sandbox;
const { InputError } = (await import(join(ROOT, "maintenance/run-evals.ts"))) as typeof RunEvals;
/* oxlint-enable typescript/no-unsafe-type-assertion */

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});
function temporary(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "sandbox-law-")));
  made.push(path);
  return path;
}
/** A folder with one file. */
function folderWith(name: string, content: string): string {
  const folder = temporary();
  writeFileSync(join(folder, name), content);
  return folder;
}
const cache = temporary();

type Options = Omit<Partial<Sandbox.Plan>, "work" | "cache"> &
  Sandbox.RunOptions & { readonly work?: string };

/** One command in a sandbox around a work. */
const inside = (command: readonly string[], options: Options = {}) =>
  inSandbox({ cache, ...options, work: options.work ?? temporary() }, (box) =>
    box.run(command, options),
  );

const failure = await inside(["sh", "-c", "bun --version && node --version"]).then(
  ({ code, err }) => (code === 0 ? undefined : err),
  String,
);
const required = process.env["SANDBOX_REQUIRED"] === "1";
/** A law that needs something of the computer. */
const needs = (missing: string | undefined) => (name: string, law: () => Promise<void>) => {
  if (missing === undefined || required) test(name, law);
  else test.skip(`${name} [skipped, ${missing.trim().split("\n")[0]}]`, law);
};
const real = needs(failure === undefined ? undefined : `no usable sandbox: ${failure}`);

/** New each time: the command line of whoever writes this file is a command line too. */
const SECRET = crypto.randomUUID();

real("S1 a secret in a hidden place cannot be read", async () => {
  const hidden = folderWith("secret.txt", SECRET);
  const shown = folderWith("secret.txt", SECRET);
  const places = [
    join(hidden, "secret.txt"),
    ...(process.platform === "darwin" ? [`/System/Volumes/Data${hidden}/secret.txt`] : []),
    ...(isHidden(ROOT) ? [join(ROOT, "maintenance/sandbox.ts")] : []),
  ];
  for (const path of places) {
    expect(readFileSync(path, "utf8")).not.toBe("");
    const { out, code } = await inside(["cat", path]);
    expect({ path, out, failed: code !== 0 }).toEqual({ path, out: "", failed: true });
  }
  // The same through a link that the program makes itself.
  const linked = await inside(["sh", "-c", `ln -s ${hidden} there; cat there/secret.txt`]);
  expect(linked.out).toBe("");
  const control = await inside(["sh", "-c", "cat ~/notes/secret.txt"], { links: { notes: shown } });
  expect(control.out).toBe(SECRET);
});

if (process.platform === "darwin")
  real("S1 the preferences of the user cannot be read through their service", async () => {
    const domain = `sandbox-law.${crypto.randomUUID()}`;
    const defaults = (...args: readonly string[]) => Bun.spawnSync(["defaults", ...args]);
    defaults("write", domain, "secret", SECRET);
    try {
      expect(defaults("read", domain, "secret").stdout.toString().trim()).toBe(SECRET);
      expect((await inside(["defaults", "read", domain, "secret"])).out).toBe("");
    } finally {
      defaults("delete", domain);
    }
  });

if (process.platform === "darwin")
  real("S1 the settings and data of Homebrew cannot be read", async () => {
    const places = ["/opt/homebrew", "/usr/local"]
      .flatMap((root) => [`${root}/etc`, `${root}/var`])
      .filter((path) => existsSync(path) && readdirSync(path).length > 0);
    for (const path of places) expect((await inside(["ls", path])).out).toBe("");
  });

real("S1 of a Node.js directly in the home folder only the packages are shown", async () => {
  const user = temporary();
  const root = join(user, ".local");
  const main = join(root, "lib/node_modules/agent/main.js");
  mkdirSync(join(main, ".."), { recursive: true });
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "share"));
  writeFileSync(join(root, "share/secret.txt"), SECRET);
  writeFileSync(join(main, "../part.txt"), "a part of the package");
  const secret = join(root, "share/secret.txt");
  const program = `#!/usr/bin/env bun
    const read = (path) => Bun.file(path).text().catch(() => "closed");
    console.log(await read(import.meta.dir + "/part.txt"), "|", await read(${JSON.stringify(secret)}));`;
  writeFileSync(main, program);
  chmodSync(main, 0o755);
  symlinkSync(main, join(root, "bin/agent"));
  const start = `
    const { inSandbox } = await import(${JSON.stringify(MODULE)});
    const plan = ${JSON.stringify({ work: temporary(), cache, program: "agent" })};
    const { out, err } = await inSandbox(plan, (box) => box.run(["agent"]));
    console.log(out + err);`;
  // The `node` in PATH can be a starter that needs the real home folder.
  const node = Bun.spawnSync(["node", "-p", "process.execPath"]).stdout.toString().trim();
  const path = [join(root, "bin"), dirname(node), process.env["PATH"]].join(":");
  const child = Bun.spawn([process.execPath, "-e", start], {
    env: { ...process.env, HOME: user, PATH: path },
    stdout: "pipe",
  });
  expect((await new Response(child.stdout).text()).trim()).toBe("a part of the package | closed");
});

real("S1 the whole home folder is never shown", async () => {
  for (const options of [{ links: { all: homedir() } }, { writable: [homedir()] }])
    await expect(inside(["true"], options)).rejects.toBeInstanceOf(InputError);
});

const canWrite = (folder: string): boolean => {
  try {
    accessSync(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

real("S2 nothing outside the writable places can be written", async () => {
  const shown = folderWith("a.txt", "as it was");
  const writable = temporary();
  const name = `sandbox-law-${basename(shown)}`;
  // Places that the user of the test can write and the sandbox shows, when the system has them.
  const open = ["/var/tmp", "/Library/Caches"].filter(canWrite);
  const outside = [temporary(), ...open, tmpdir()].map((folder) => join(folder, name));
  const work = temporary();
  const lines = [
    ...outside.map((path) => `echo x > ${path}`),
    `echo x > ${shown}/a.txt`,
    `echo x > ${shown}/b.txt`,
    `rm ${shown}/a.txt`,
    `echo x > ${writable}/c.txt`,
    `echo x > ~/.bun/install/cache/${name}`,
    "echo x > d.txt",
    "echo x > ~/e.txt",
    'echo x > "$TMPDIR/f.txt"',
    "cat ~/e.txt $TMPDIR/f.txt",
  ];
  const { out } = await inside(["sh", "-c", lines.join("\n")], {
    work,
    links: { shown },
    writable: [writable],
  });
  const written = outside.filter((path) => existsSync(path));
  for (const path of written) rmSync(path);
  expect(written).toEqual([]);
  expect(readdirSync(shown)).toEqual(["a.txt"]);
  expect(readFileSync(join(shown, "a.txt"), "utf8")).toBe("as it was");
  // The control: the same command writes where it may.
  expect(out).toBe("x\nx\n");
  for (const path of [join(writable, "c.txt"), join(cache, name), join(work, "d.txt")])
    expect(readFileSync(path, "utf8")).toBe("x\n");
});

if (process.platform === "darwin")
  real("S2 git of the system may keep its cache and nothing else beside it", async () => {
    const own = Bun.spawnSync(["getconf", "DARWIN_USER_TEMP_DIR"]).stdout.toString().trim();
    const [allowed, other] = [`xcrun_db-law-${SECRET}`, `law-${SECRET}`].map((name) =>
      join(realpathSync(own), name),
    );
    const { out, err } = await inside(["/usr/bin/git", "--version"]);
    expect({ out: out.startsWith("git version"), err }).toEqual({ out: true, err: "" });
    const lines = `echo x > ${allowed} && rm ${allowed} && echo cache; echo x > ${other} && rm ${other} && echo other`;
    expect((await inside(["sh", "-c", lines])).out).toBe("cache\n");
  });

const address = Object.values(networkInterfaces())
  .flatMap((all) => all ?? [])
  .find(({ family, internal }) => family === "IPv4" && !internal)?.address;

needs(failure ?? (address === undefined ? "this computer has no external address" : undefined))(
  "S3 without a network no other computer can be reached",
  async () => {
    if (address === undefined) throw new Error("this computer has no external address");
    const server = Bun.serve({ hostname: "0.0.0.0", port: 0, fetch: () => new Response("here") });
    try {
      // 192.0.2.1 belongs to nobody: a closed network refuses at once, an open one lets it wait.
      const program = `
        const { connect } = require("node:net");
        const foreign = new Promise((answer) => {
          const socket = connect(80, "192.0.2.1");
          socket.setTimeout(1000, () => answer("waits"));
          socket.on("error", ({ code }) => answer(code));
        });
        const ask = (url) =>
          fetch(url, { signal: AbortSignal.timeout(5000) }).then((one) => one.text(), () => "none");
        const own = Bun.serve({ port: 0, fetch: () => new Response("own") });
        console.log(await foreign);
        console.log(await ask("http://localhost:" + own.port));
        console.log(await ask("http://${address}:${server.port}"));
        process.exit(0);`;
      const ask = async (network: boolean) =>
        (await inside(["bun", "-e", program], { network })).out.trim().split("\n");
      const [foreign, loopback, computer] = await ask(false);
      expect(["EPERM", "ENETUNREACH"]).toContain(foreign ?? "");
      expect(loopback).toBe("own");
      // macOS cannot tell the addresses of this computer from its loopback.
      if (process.platform !== "darwin") expect(computer).toBe("none");
      const [open, ...others] = await ask(true);
      expect(open).not.toBe("EPERM");
      expect(others).toEqual(["own", "here"]);
    } finally {
      await server.stop(true);
    }
  },
);

test("S4 an unknown system and a missing program are input errors", () => {
  for (const platform of ["win32", "freebsd"] as const)
    expect(() => systemOf(platform)).toThrow(InputError);
  const tools = temporary();
  mkdirSync(join(tools, "node_modules/playwright-core"), { recursive: true });
  const work = folderWith("a.txt", "");
  for (const args of [
    ["eval-agent.ts", "opus-5.6", work],
    ["check-work.ts", "--known", "--tools", tools],
  ]) {
    const [file = "", ...rest] = args;
    const { exitCode, stdout, stderr } = Bun.spawnSync(
      [process.execPath, join(ROOT, "maintenance", file), ...rest],
      { env: { HOME: homedir(), PATH: "/nowhere", CLAUDE_CODE_OAUTH_TOKEN: "none" } },
    );
    expect(stderr.toString()).toMatch(/there is no sandbox/);
    expect({ exitCode, out: stdout.toString() }).toEqual({ exitCode: 2, out: "" });
  }
});

/** Starts programs in sessions of their own that hold the output, and ends when they are at work. */
const LEAVES = `
  import { existsSync } from "node:fs";
  const leave = (command, cwd) =>
    Bun.spawn(command, { cwd, detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();
  const app = process.cwd();
  leave(["sh", "-c", "while :; do echo x >> system.txt; sleep 0.05; done"], app);
  leave(["bun", "-e", \`setInterval(() => require("node:fs").appendFileSync("\${app}/bun.txt", "x"), 50)\`], "/");
  while (!["system.txt", "bun.txt"].every((name) => existsSync(name))) await Bun.sleep(20);
  console.log("done");`;

real("S5 what a program leaves behind ends with it", async () => {
  const work = temporary();
  await inSandbox({ work, cache }, async (box) => {
    expect(await box.run(["bun", "-e", LEAVES])).toMatchObject({ out: "done\n", code: 0 });
    // The next program meets nothing of the one before.
    const sizes = "wc -c < system.txt; wc -c < bun.txt";
    const { out } = await box.run(["sh", "-c", `${sizes}; sleep 0.5; ${sizes}`]);
    const [system, bun, ...later] = out.trim().split(/\s+/);
    expect(Number(system)).toBeGreaterThan(0);
    expect(Number(bun)).toBeGreaterThan(0);
    expect(later).toEqual([system ?? "", bun ?? ""]);
  });
});

real("S5 a process that cannot be found does not hold the run", async () => {
  const program =
    'Bun.spawn(["sleep", "40"], { cwd: "/", detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref(); console.log("done")';
  const began = performance.now();
  expect(await inside(["bun", "-e", program])).toMatchObject({ out: "done\n", code: 0 });
  expect(performance.now() - began).toBeLessThan(30_000);
});

real("S5 the time limit ends a program that hangs", async () => {
  const began = performance.now();
  const ran = await inside(["sh", "-c", "echo begun; sleep 40 & wait"], { seconds: 1 });
  expect(ran).toMatchObject({ out: "begun\n", code: 124 });
  expect(performance.now() - began).toBeLessThan(30_000);
});

real("S5 a process outside is not ended", async () => {
  const work = temporary();
  const outside = Bun.spawn(["sleep", "60"]);
  // Like a shell of the user that stands in the folder of the work.
  const there = Bun.spawn(["sleep", "60"], { cwd: work });
  try {
    await inside(["sh", "-c", `kill -9 ${outside.pid}; kill -9 ${there.pid}; true`], { work });
    await Bun.sleep(100);
    expect([outside.exitCode, outside.signalCode]).toEqual([null, null]);
    expect([there.exitCode, there.signalCode]).toEqual([null, null]);
  } finally {
    outside.kill("SIGKILL");
    there.kill("SIGKILL");
  }
});

real("S6 the work is back and the home is gone", async () => {
  const work = folderWith("before.txt", "before");
  const home = await inSandbox({ work, cache }, async (box) => {
    // Some tools take the right to write from their folders.
    await box.run(["sh", "-c", "echo x > made.txt; mkdir ~/a; echo x > ~/a/b; chmod 500 ~/a"]);
    expect(existsSync(box.home)).toBe(true);
    return box.home;
  });
  expect(readdirSync(work).toSorted()).toEqual(["before.txt", "made.txt"]);
  expect(existsSync(home)).toBe(false);
  await expect(
    inSandbox({ work, cache }, () => Promise.reject(new Error("a fault of the caller"))),
  ).rejects.toThrow("a fault of the caller");
  expect(readdirSync(work).toSorted()).toEqual(["before.txt", "made.txt"]);
});

real("S6 a work that was removed or exchanged comes back as a folder", async () => {
  for (const more of ["true", "ln -s /usr app"]) {
    const work = folderWith("before.txt", "before");
    await inside(["sh", "-c", `cd ~; rm -rf app; ${more}`], { work });
    expect(lstatSync(work).isDirectory()).toBe(true);
    expect(readdirSync(work)).not.toContain("before.txt");
    expect(readdirSync(work)).not.toContain("bin");
  }
});

real("S6 a signal puts the work back before the end", async () => {
  for (const [signal, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
    ["SIGHUP", 129],
  ] as const) {
    const work = folderWith("before.txt", "before");
    const program = `
      const { inSandbox } = await import(${JSON.stringify(MODULE)});
      await inSandbox(${JSON.stringify({ work, cache })}, (box) =>
        box.run(["sh", "-c", "echo x > made.txt; echo $HOME; sleep 40"], {
          onOutput: (part) => Bun.write(Bun.stdout, part),
        }));`;
    const child = Bun.spawn([process.execPath, "-e", program], { stdout: "pipe", stderr: "pipe" });
    const reader = child.stdout.getReader();
    const home = new TextDecoder().decode((await reader.read()).value).trim();
    expect(existsSync(home)).toBe(true);
    child.kill(signal);
    expect(await child.exited).toBe(code);
    expect(readdirSync(work).toSorted()).toEqual(["before.txt", "made.txt"]);
    expect(existsSync(home)).toBe(false);
  }
});

real("S6 after a signal nothing new is started", async () => {
  const [work, other] = [folderWith("before.txt", "before"), temporary()];
  // Two at a time, like the known works. The second one takes longer to close, because it leaves
  // something behind, and the first one would go on to its next work in the meantime.
  const program = `
    const { inSandbox } = await import(${JSON.stringify(MODULE)});
    const ready = (part) => Bun.write(Bun.stdout, part);
    const start = (work, command) =>
      inSandbox({ work, cache: ${JSON.stringify(cache)} }, (box) => box.run(command, { onOutput: ready }));
    const list = async () => {
      await start(${JSON.stringify(work)}, ["sh", "-c", "echo ready; sleep 40"]).catch(() => {});
      await start(${JSON.stringify(work)}, ["sh", "-c", "echo x > again.txt; sleep 40"]);
    };
    const leaves = 'for (let n = 0; n < 3; n += 1) Bun.spawn(["sleep", "40"], { detached: true }); console.log("ready"); setInterval(() => {}, 1000)';
    await Promise.all([list(), start(${JSON.stringify(other)}, ["bun", "-e", leaves])]);`;
  const child = Bun.spawn([process.execPath, "-e", program], { stdout: "pipe", stderr: "pipe" });
  const reader = child.stdout.getReader();
  let said = "";
  // An end of the output before that is a failure below.
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    said += new TextDecoder().decode(part.value);
    if (said.split("ready").length === 3) break;
  }
  child.kill("SIGTERM");
  expect(await child.exited).toBe(143);
  expect(readdirSync(work)).toEqual(["before.txt"]);
});

real("S7 a hidden entry of a writable folder cannot be read", async () => {
  const account = folderWith("login.txt", "the login");
  writeFileSync(join(account, "notes.md"), SECRET);
  mkdirSync(join(account, "skills"));
  writeFileSync(join(account, "skills/one.md"), SECRET);
  const hidden = ["notes.md", "skills", "missing"].map((name) => join(account, name));
  const command = `cat ${account}/notes.md ${account}/skills/one.md; ls ${account}/skills; cat ${account}/login.txt; echo x > ${account}/new.txt`;
  const { out } = await inside(["sh", "-c", command], { writable: [account], hidden });
  expect(out).toBe("the login");
  expect(readFileSync(join(account, "new.txt"), "utf8")).toBe("x\n");
  expect(readFileSync(join(account, "skills/one.md"), "utf8")).toBe(SECRET);

  symlinkSync("/usr/share", join(account, "agents"));
  await expect(
    inside(["true"], { writable: [account], hidden: [join(account, "agents")] }),
  ).rejects.toBeInstanceOf(InputError);
});

real("S8 the path of the work and the environment stay unknown", async () => {
  const work = join(temporary(), "a-task/with/work");
  mkdirSync(work, { recursive: true });
  let shown = "";
  const mark = crypto.randomUUID();
  const command = `pwd; node -p 'process.cwd()'; env; echo $KEY; sleep 0.5; echo ${mark}`;
  process.env["OURS"] = "a value of ours";
  const { out } = await inside(["sh", "-c", command], {
    work,
    env: { KEY: SECRET },
    onOutput: () => {
      shown ||= Bun.spawnSync(["ps", "-axww", "-o", "command="]).stdout.toString();
    },
  }).finally(() => delete process.env["OURS"]);
  // Only a yes or no: a failure would print our environment, and with it our keys.
  expect(out.includes("OURS")).toBe(false);
  expect(out).toMatch(/^\S+\/app\n\S+\/app\n/);
  expect(out).toContain(`KEY=${SECRET}`);
  expect(out).not.toContain("a-task");
  // Not the texts themselves: a failure would print the command lines of the whole computer.
  expect({ command: shown.includes(mark), secret: shown.includes(SECRET) }).toEqual({
    command: true,
    secret: false,
  });
});

/** The folder that an error names, which is then removed after the test. */
function namedIn(error: string): string {
  const app = /it lies in (\/\S+\/app)$/m.exec(error)?.[1] ?? "";
  if (app !== "") made.push(resolve(app, ".."));
  return app;
}
/** Somebody makes a folder with a file at the place of a work that is away. */
function take(place: string): void {
  mkdirSync(place);
  writeFileSync(join(place, "foreign.txt"), "foreign");
}

if (process.platform === "darwin") {
  real("S9 a work whose place was taken stays where it is", async () => {
    const work = folderWith("before.txt", "before");
    const ended = await inSandbox({ work, cache }, async (box) => {
      await box.run(["sh", "-c", "echo x > made.txt"]);
      take(work);
    }).catch((error: unknown) => error);
    expect(ended).toBeInstanceOf(NotBack);
    expect(String(ended)).toContain(`could not be put back to ${work}`);
    expect(readdirSync(namedIn(String(ended))).toSorted()).toEqual(["before.txt", "made.txt"]);
    expect(readdirSync(work)).toEqual(["foreign.txt"]);
  });

  real("S9 a work that cannot be moved stays where it is", async () => {
    const work = folderWith("before.txt", "before");
    // macOS does not move a folder that its owner may not write to.
    const ended = await inside(["chmod", "500", "."], { work }).catch((error: unknown) => error);
    expect(ended).toBeInstanceOf(NotBack);
    const app = namedIn(String(ended));
    expect(readdirSync(app)).toEqual(["before.txt"]);
    chmodSync(app, 0o700);
    expect(existsSync(work)).toBe(false);
  });

  real("S9 the error is there after a signal", async () => {
    const work = folderWith("before.txt", "before");
    const program = `
      const { inSandbox } = await import(${JSON.stringify(MODULE)});
      await inSandbox(${JSON.stringify({ work, cache })}, (box) =>
        box.run(["sh", "-c", "echo ready; sleep 40"], {
          onOutput: (part) => Bun.write(Bun.stdout, part),
        }));`;
    const child = Bun.spawn([process.execPath, "-e", program], { stdout: "pipe", stderr: "pipe" });
    await child.stdout.getReader().read();
    take(work);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    const error = await new Response(child.stderr).text();
    expect(readdirSync(namedIn(error))).toEqual(["before.txt"]);
    expect(readdirSync(work)).toEqual(["foreign.txt"]);
  });

  real("S9 check-work.ts says where the copy of the work lies", async () => {
    const tools = temporary();
    mkdirSync(join(tools, "node_modules/playwright-core"), { recursive: true });
    const [mark, own] = [`mark-${SECRET}`, temporary()];
    const preinstall = `echo x > ${mark}; until [ -e go ]; do sleep 0.1; done`;
    const work = folderWith("package.json", JSON.stringify({ scripts: { preinstall } }));
    const args = [work, "a-star-that-reacts-at-once", "--tools", tools, "--cache", cache];
    const child = Bun.spawn([process.execPath, join(ROOT, "maintenance/check-work.ts"), ...args], {
      env: { ...process.env, TMPDIR: own },
      stdout: "pipe",
      stderr: "pipe",
    });
    let app: string | undefined;
    while (app === undefined && child.exitCode === null) {
      await Bun.sleep(50);
      app = readdirSync("/private/tmp")
        .filter((name) => name.startsWith("home-"))
        .map((name) => join("/private/tmp", name, "app"))
        .find((path) => existsSync(join(path, mark)));
    }
    const copy = readdirSync(own).find((name) => name.startsWith("check-")) ?? "";
    take(join(own, copy, "work"));
    writeFileSync(join(app ?? own, "go"), "");
    const error = await new Response(child.stderr).text();
    expect(await child.exited).toBe(1);
    expect(namedIn(error)).toBe(app ?? "");
    expect(existsSync(join(app ?? "", "package.json"))).toBe(true);
  });
}
