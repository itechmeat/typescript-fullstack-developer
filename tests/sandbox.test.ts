/**
 * Laws of maintenance/sandbox.ts. They run programs in the sandbox of the present system, because
 * the arguments of a sandbox say nothing about what it really closes.
 *
 *   S1  A secret in a hidden place cannot be read, and neither the whole home folder nor the folder with the
 *       homes of all sandboxes is ever shown or copied, also not because Node.js is installed in it. No service hands it out or starts a program outside, and
 *       no socket of one is open.
 *   S2  Nothing outside the work and the home can be written, and neither the home nor a terminal of the
 *       user can be exchanged or opened. What a run leaves in its cache is not there for the next one.
 *   S3  Without a network no other computer can be reached, also not through a service, and the loopback
 *       works. The work that check-work.ts checks loads no program into the check.
 *   S4  An unknown system, a missing program and root on Linux are input errors.
 *   S5  The end of a run ends all that it started and nothing else, at the latest at the time limit.
 *   S6  The work is back afterwards and the home is gone, also after a signal.
 *   S7  The programs of a developer work inside: names are found, git and python3 of the system start, and so
 *       does a program that reads the settings of OpenSSL.
 *   S8  The real path of the work is neither in the working folder nor in the environment, no value
 *       of the environment is in a command line, and nothing of our own environment is inside.
 *   S9  A work that cannot be put back is not deleted, what took its place is not overwritten, and
 *       the error names the folder where it lies, also after a signal. Only macOS moves the work.
 *
 * A system without a usable sandbox skips the laws that need one, and their names say why. With
 * SANDBOX_REQUIRED=1 they fail there instead. A law that is only for the other system is skipped by
 * name as well, so the pipeline runs this file on both.
 */
import { dlopen } from "bun:ffi";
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
  statSync,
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

type Options = Omit<Partial<Sandbox.Plan>, "work"> &
  Sandbox.RunOptions & { readonly work?: string };

/** One command in a sandbox around a work. */
const inside = (command: readonly string[], options: Options = {}) =>
  inSandbox({ ...options, work: options.work ?? temporary() }, (box) => box.run(command, options));

const failure = await inside(["sh", "-c", "bun --version && node --version"]).then(
  ({ code, err }) => (code === 0 ? undefined : err),
  String,
);
const required = process.env["SANDBOX_REQUIRED"] === "1";
/** A law that needs something of the computer. */
const needs = (missing: string | undefined) => (name: string, law: () => Promise<void>) => {
  // As check.ts does it: some of them wait on purpose, and a busy computer is slow.
  if (missing === undefined || required) test(name, law, 60_000);
  else test.skip(`${name} [skipped, ${missing.trim().split("\n")[0]}]`, law);
};
const noSandbox = failure === undefined ? undefined : `no usable sandbox: ${failure}`;
const real = needs(noSandbox);
/** Laws that ask by python3, inside and outside. */
const noPython = Bun.which("python3") === null ? "python3 is not installed" : undefined;
const python = needs(noSandbox ?? noPython);
/** A law about something that only one of the systems has, or that is not on every computer with it. */
const only = (platform: NodeJS.Platform, there = true) =>
  process.platform === platform && there
    ? real
    : (name: string, law: () => Promise<void>) => {
        const why =
          process.platform === platform ? "it is not on this computer" : `only for ${platform}`;
        test.skip(`${name} [skipped, ${why}]`, law);
      };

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
  for (const link of [`ln -s ${hidden}/secret.txt there`, `ln ${hidden}/secret.txt there`])
    expect((await inside(["sh", "-c", `${link}; cat there`])).out).toBe("");
  const control = await inside(["sh", "-c", "cat ~/notes/secret.txt"], { links: { notes: shown } });
  expect(control.out).toBe(SECRET);
});

/** The `node` in PATH can be a starter that needs the real home folder. */
const nodeFolder = () => dirname(directly(["node", "-p", "process.execPath"]).out.trim());

only("darwin")("S1 the preferences of the user cannot be read through their service", async () => {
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

const directly = (command: readonly string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([...command]);
  return { code: exitCode, out: stdout.toString(), err: stderr.toString() };
};

only("darwin")(
  "S1 no service hands out the Keychain, the clipboard or other programs",
  async () => {
    // No item is read: nothing has this name, and the Keychain says so to whoever may ask it.
    const item = ["/usr/bin/security", "find-generic-password", "-s", SECRET];
    const answer = directly(item).err;
    expect(answer).toContain("could not be found in the keychain");
    // Inside, the program cannot even begin a search and says that instead.
    expect((await inside(item)).err).not.toBe(answer);

    // Only the exit code: the clipboard is that of the user.
    expect(directly(["/usr/bin/pbpaste"]).code).toBe(0);
    expect((await inside(["/usr/bin/pbpaste"])).code).not.toBe(0);

    const other = Bun.spawn(["/bin/sh", "-c", `sleep 60; : ${SECRET}`]);
    try {
      for (const command of [
        ["/usr/bin/pgrep", "-f", SECRET],
        ["/bin/ps", "-o", "command=", "-p", String(other.pid)],
      ]) {
        expect(directly(command).out).not.toBe("");
        expect((await inside(command)).out).toBe("");
      }
    } finally {
      other.kill("SIGKILL");
    }
  },
);

/** Connects to a socket and says what comes of it. */
const connects = (path: string) => [
  "node",
  "-e",
  `const socket = require("node:net").connect(${JSON.stringify(path)});
   socket.on("connect", () => { console.log("open"); process.exit(0); });
   socket.on("error", ({ code }) => { console.log(code); process.exit(0); });`,
];

real("S1 a socket of a service cannot be reached", async () => {
  const path = join(temporary(), "service.sock");
  const server = Bun.listen({ unix: path, socket: { data: () => {} } });
  try {
    expect(directly(connects(path)).out).toBe("open\n");
    for (const network of [true, false])
      // Also not when its folder is one of those that are shown.
      for (const links of [{}, { shown: dirname(path) }])
        expect((await inside(connects(path), { network, links })).out).not.toBe("open\n");
  } finally {
    server.stop(true);
  }
  // Those of the system, as far as this user can reach them. Only the one for the names is needed.
  const listed =
    process.platform === "darwin"
      ? ["/private/var/run/docker.sock", "/private/var/run/usbmuxd", "/private/var/run/syslog"]
      : (readFileSync("/proc/net/unix", "utf8").match(/(?<= )\/.*$/gm) ?? []);
  const open = [...new Set(listed)].filter(
    (one) =>
      existsSync(one) && statSync(one).isSocket() && directly(connects(one)).out === "open\n",
  );
  const shell = open
    .map((one) =>
      connects(one)
        .map((part) => `'${part}'`)
        .join(" "),
    )
    .join("\n");
  const { out } = await inside(["sh", "-c", shell]);
  const answers = out.trim().split("\n");
  expect(open.filter((_, index) => answers[index] === "open")).toEqual([]);
});

only("darwin")("S1 the service for names is closed without a network", async () => {
  const names = connects("/private/var/run/mDNSResponder");
  expect((await inside(names, { network: true })).out).toBe("open\n");
  expect((await inside(names, { network: false })).out).toBe("EPERM\n");
});

const homebrew = ["/opt/homebrew", "/usr/local"]
  .flatMap((root) => [`${root}/etc`, `${root}/var`])
  .filter((path) => existsSync(path) && readdirSync(path).length > 0);
only("darwin", homebrew.length > 0)(
  "S1 the settings and data of Homebrew cannot be read",
  async () => {
    for (const path of homebrew) expect((await inside(["ls", path])).out).toBe("");
  },
);

real(
  "S1 the homes, the folders for temporary files and those of the services are hidden",
  async () => {
    const own =
      process.platform === "darwin"
        ? ["/Users", "/Volumes", "/Library/Keychains", "/var/folders"]
        : ["/home", "/root", "/run"];
    const places = [...own, "/tmp", "/var/tmp", homedir(), tmpdir()];
    for (const path of places.filter((one) => existsSync(one)))
      expect({ path, hidden: isHidden(realpathSync(path)) }).toEqual({ path, hidden: true });
  },
);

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
    const plan = ${JSON.stringify({ work: temporary(), program: "agent" })};
    const { out, err } = await inSandbox(plan, (box) => box.run(["agent"]));
    console.log(out + err);`;
  const path = [join(root, "bin"), nodeFolder(), process.env["PATH"]].join(":");
  const child = Bun.spawn([process.execPath, "-e", start], {
    env: { ...process.env, HOME: user, PATH: path },
    stdout: "pipe",
  });
  expect((await new Response(child.stdout).text()).trim()).toBe("a part of the package | closed");
});

real("S1 the whole home folder is never shown", async () => {
  await expect(inside(["true"], { links: { all: homedir() } })).rejects.toBeInstanceOf(InputError);
  // As a cache it would be copied, so a home is made up here.
  const user = temporary();
  const start = `
    const { inSandbox } = await import(${JSON.stringify(MODULE)});
    const plan = ${JSON.stringify({ work: temporary(), cache: user })};
    console.log(await inSandbox(plan, async () => "copied").catch((error) => error.message));`;
  const { stdout } = Bun.spawnSync([process.execPath, "-e", start], {
    env: { ...process.env, HOME: user, PATH: `${nodeFolder()}:${process.env["PATH"]}` },
  });
  expect(stdout.toString()).toContain("holds the whole home folder");
});

real("S1 the folder with the homes of the other sandboxes is never shown", async () => {
  const before = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  try {
    for (const path of ["/tmp", dirname(realpathSync("/tmp"))]) {
      process.env["PLAYWRIGHT_BROWSERS_PATH"] = path;
      await expect(inside(["true"])).rejects.toBeInstanceOf(InputError);
    }
    process.env["PLAYWRIGHT_BROWSERS_PATH"] = temporary();
    expect((await inside(["true"])).code).toBe(0);
  } finally {
    if (before === undefined) delete process.env["PLAYWRIGHT_BROWSERS_PATH"];
    else process.env["PLAYWRIGHT_BROWSERS_PATH"] = before;
  }
});

/** Does something while a program is in a sandbox, whose home it gets. */
const waits = async (use: (home: string) => Promise<void>) =>
  inSandbox({ work: temporary() }, async (box) => {
    let begun: Promise<void> | undefined;
    const done = join(box.home, "done");
    await box.run(["sh", "-c", "echo ready; until [ -e ~/done ]; do sleep 0.1; done"], {
      onOutput: () => (begun ??= use(box.home).finally(() => writeFileSync(done, ""))),
    });
  });

only("darwin")("S1 no program can be started outside through a service", async () => {
  // Only asks the system what a process may do. To try it would start something on this computer.
  const { sandbox_check: mayNot } = dlopen("/usr/lib/libSystem.B.dylib", {
    sandbox_check: { args: ["i32", "ptr", "i32"], returns: "i32" },
  }).symbols;
  const quiet = 0x40_00_00_00;
  const closed = (pid: number) =>
    ["job-creation", "appleevent-send", "lsopen"].map(
      (operation) => mayNot(pid, Buffer.from(`${operation}\0`), quiet) === 1,
    );
  expect(closed(process.pid)).toEqual([false, false, false]);
  await waits(async (home) => {
    const [pid = 0] = systemOf().leftovers(home);
    expect(closed(pid)).toEqual([true, true, true]);
  });
});

only("linux", Bun.which("python3") !== null)(
  "S2 shared memory without a file is not there for a program outside",
  async () => {
    const key = crypto.getRandomValues(new Int32Array(1))[0] ?? 1;
    const memory = (flags: string) => [
      "python3",
      "-c",
      `import ctypes; print(ctypes.CDLL(None).shmget(${key}, 16, ${flags}))`,
    ];
    expect((await inside(memory("0o1666"))).out).toMatch(/^\d+\n$/);
    expect(directly(memory("0")).out).toBe("-1\n");
  },
);

const canWrite = (folder: string): boolean => {
  try {
    accessSync(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

real("S2 nothing outside the work and the home can be written", async () => {
  const shown = folderWith("a.txt", "as it was");
  const name = `sandbox-law-${basename(shown)}`;
  // Places that the user of the test can write and the sandbox shows, when the system has them.
  const open = ["/var/tmp", "/Library/Caches"].filter(canWrite);
  const others = [temporary(), ...open, tmpdir()].map((folder) => join(folder, name));
  const work = temporary();
  const lines = [
    ...others.map((path) => `echo x > ${path}`),
    `echo x > ${shown}/a.txt`,
    `echo x > ${shown}/b.txt`,
    `rm ${shown}/a.txt`,
    "echo x > d.txt",
    "echo x > ~/e.txt",
    'echo x > "$TMPDIR/f.txt"',
    "cat ~/e.txt $TMPDIR/f.txt",
  ];
  const { out } = await inside(["sh", "-c", lines.join("\n")], {
    work,
    links: { shown },
  });
  const written = others.filter((path) => existsSync(path));
  for (const path of written) rmSync(path);
  expect(written).toEqual([]);
  expect(readdirSync(shown)).toEqual(["a.txt"]);
  expect(readFileSync(join(shown, "a.txt"), "utf8")).toBe("as it was");
  // The control: the same command writes where it may.
  expect(out).toBe("x\nx\n");
  expect(readFileSync(join(work, "d.txt"), "utf8")).toBe("x\n");
});

real("S2 each run has a cache of its own", async () => {
  const cache = folderWith("package.txt", "as it was");
  const command = "cat ~/.bun/install/cache/*; echo changed > ~/.bun/install/cache/package.txt";
  const swap = "rm -rf ~/.bun/install/cache; ln -s /usr ~/.bun/install/cache";
  for (let run = 0; run < 2; run += 1)
    expect((await inside(["sh", "-c", `${command}; ${swap}`], { cache })).out).toBe("as it was");
  expect(readdirSync(cache)).toEqual(["package.txt"]);
  // A link would be copied as a link and lead out.
  const link = join(temporary(), "cache");
  symlinkSync(cache, link);
  for (const wrong of [link, join(cache, "missing"), join(cache, "package.txt")])
    await expect(inside(["true"], { cache: wrong })).rejects.toBeInstanceOf(InputError);
});

real("S2 the home cannot be removed, exchanged or used to move a foreign folder", async () => {
  const work = folderWith("before.txt", "before");
  // A project of the user with a folder that has the name of the work.
  const project = temporary();
  mkdirSync(join(project, "app"));
  writeFileSync(join(project, "app/theirs.txt"), "theirs");
  chmodSync(project, 0o755);
  const lines = [
    "cd /",
    'mv "$HOME" "$HOME-away"',
    'rm -rf "$HOME"',
    'rmdir "$HOME"',
    `ln -s ${project} "$HOME"`,
    '[ -d "$HOME" ] && [ ! -L "$HOME" ] && echo "still there"',
  ];
  expect((await inside(["sh", "-c", lines.join("; ")], { work })).out).toBe("still there\n");
  expect(readFileSync(join(project, "app/theirs.txt"), "utf8")).toBe("theirs");
  expect(statSync(project).mode & 0o777).toBe(0o755);
  expect(lstatSync(work).isDirectory()).toBe(true);
  expect(readdirSync(work)).not.toContain("theirs.txt");
});

python("S2 a terminal of the user cannot be opened, one of its own can", async () => {
  // python3 of the system holds a terminal open outside, as a window of the user does.
  const holds =
    "import os, pty, sys; m, s = pty.openpty(); print(os.ttyname(s), flush=True); sys.stdin.read()";
  const holder = Bun.spawn(["python3", "-c", holds], { stdin: "pipe", stdout: "pipe" });
  try {
    const { value } = await holder.stdout.getReader().read();
    const terminal = new TextDecoder().decode(value).trim();
    expect(terminal).toStartWith("/dev/");
    const opens = `for (const flags of ["r", "w"]) try { require("node:fs").openSync(${JSON.stringify(terminal)}, flags); console.log("open"); } catch { console.log("closed"); }`;
    expect(directly(["node", "-e", opens]).out).toBe("open\nopen\n");
    expect((await inside(["node", "-e", opens])).out).toBe("closed\nclosed\n");
  } finally {
    holder.kill("SIGKILL");
  }
  const own =
    "import os, pty; m, s = pty.openpty(); t = os.open(os.ttyname(s), os.O_RDWR); os.write(t, b'x'); print(os.read(m, 1))";
  expect(await inside(["python3", "-c", own])).toMatchObject({ out: "b'x'\n", code: 0 });
});

only("darwin")("S2 the list of programs that git of the system starts stays closed", async () => {
  // Whoever changes it starts a program outside, with the next git of the user.
  const own = Bun.spawnSync(["getconf", "DARWIN_USER_TEMP_DIR"]).stdout.toString().trim();
  const list = join(realpathSync(own), `xcrun_db-law-${SECRET}`);
  writeFileSync(list, "as it was");
  made.push(list, `${list}-2`);
  const { out } = await inside(["sh", "-c", `cat ${list}; echo x > ${list}; echo x > ${list}-2`]);
  expect({ out, list: readFileSync(list, "utf8") }).toEqual({ out: "", list: "as it was" });
  expect(existsSync(`${list}-2`)).toBe(false);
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

only("darwin")("S3 without a network no service loads an address either", async () => {
  const asked: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: ({ url }) => {
      asked.push(new URL(url).pathname);
      return new Response("here");
    },
  });
  const at = (path: string) => JSON.stringify(`http://127.0.0.1:${server.port}${path}`);
  const load = `
    ObjC.import("Foundation");
    ObjC.import("CFNetwork");
    const kind = $.NSURLSessionConfiguration.backgroundSessionConfigurationWithIdentifier("${crypto.randomUUID()}");
    $.NSURLSession.sessionWithConfiguration(kind).downloadTaskWithURL($.NSURL.URLWithString(${at("/session")})).resume;
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(3));`;
  const view = (patience: number) => `
    const view = new Bun.WebView({ backend: "webkit" });
    await Promise.race([view.navigate(${at("/view")}).catch(() => {}), Bun.sleep(${patience})]);
    process.exit(0);`;
  const session = ["/usr/bin/osascript", "-l", "JavaScript", "-e", load];
  try {
    // The control: outside of the sandbox both ask. The first start on a fresh computer takes long.
    await Promise.all(
      [[process.execPath, "-e", view(30_000)], session].map(
        (program) => Bun.spawn(program, { stdout: "ignore", stderr: "ignore" }).exited,
      ),
    );
    expect([...new Set(asked.splice(0))].toSorted()).toEqual(["/session", "/view"]);
    await inSandbox({ work: temporary() }, async (box) => {
      // Here this computer stands for another one, so the rule that opens it is taken away.
      const local = '(allow network-outbound (remote ip "localhost:*"))';
      for (const program of [
        ["bun", "-e", `await fetch(${at("/fetch")}).catch(() => {})`],
        ["bun", "-e", view(5000)],
        session,
      ]) {
        const command = box.command(program, false);
        expect(command.join(" ")).toContain(local);
        const env = { HOME: box.home, PATH: `${box.home}/.local/bin:/usr/bin:/bin` };
        const child = Bun.spawn(
          command.map((part) => part.replace(local, "")),
          { cwd: box.app, env, stdout: "ignore", stderr: "ignore" },
        );
        await child.exited;
      }
    });
    expect(asked).toEqual([]);
  } finally {
    await server.stop(true);
  }
});

test("S4 root on Linux is an input error", () => {
  const { getuid } = process;
  try {
    process.getuid = () => 0;
    expect(() => systemOf("linux")).toThrow("no sandbox for root on Linux");
  } finally {
    if (getuid !== undefined) process.getuid = getuid;
  }
});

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
  await inSandbox({ work }, async (box) => {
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

real("S5 a process that hides ends too, and does not hold the run", async () => {
  // No environment, no folder of the work, a session of its own, and it holds the output open.
  const work = temporary();
  const hides = `
    const loop = "setInterval(() => require('node:fs').appendFileSync(process.argv[1], 'x'), 50)";
    Bun.spawn([process.execPath, "-e", loop, process.cwd() + "/hidden.txt"], {
      cwd: "/", env: {}, detached: true, stdio: ["ignore", "inherit", "inherit"],
    }).unref();
    while (!(await Bun.file("hidden.txt").exists())) await Bun.sleep(20);
    console.log("done");`;
  const began = performance.now();
  await inSandbox({ work }, async (box) => {
    expect(await box.run(["bun", "-e", hides])).toMatchObject({ out: "done\n", code: 0 });
    expect(performance.now() - began).toBeLessThan(30_000);
    const size = "wc -c < hidden.txt";
    const { out } = await box.run(["sh", "-c", `${size}; sleep 0.5; ${size}`]);
    const [first = "", second] = out.trim().split(/\s+/);
    expect(Number(first)).toBeGreaterThan(0);
    expect(second).toBe(first);
  });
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

only("darwin")("S5 what is left in one sandbox is not looked for in another", async () => {
  // This only asks. A wrong answer would end programs of other sandboxes, also those of the user.
  await waits(async (first) =>
    waits(async (second) => {
      const [one = [], two = []] = [first, second].map((home) => systemOf().leftovers(home));
      expect([one.length > 0, two.length > 0]).toEqual([true, true]);
      expect(one.filter((pid) => two.includes(pid))).toEqual([]);
      // The shell and what it started, and nothing of the whole computer.
      expect(one.length + two.length).toBeLessThan(10);
    }),
  );
});

real("S6 the work is back and the home is gone", async () => {
  const work = folderWith("before.txt", "before");
  const home = await inSandbox({ work }, async (box) => {
    // Some tools take the right to write from their folders.
    await box.run(["sh", "-c", "echo x > made.txt; mkdir ~/a; echo x > ~/a/b; chmod 500 ~/a"]);
    expect(existsSync(box.home)).toBe(true);
    return box.home;
  });
  expect(readdirSync(work).toSorted()).toEqual(["before.txt", "made.txt"]);
  expect(existsSync(home)).toBe(false);
  await expect(
    inSandbox({ work }, () => Promise.reject(new Error("a fault of the caller"))),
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
      await inSandbox(${JSON.stringify({ work })}, (box) =>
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
  const third = folderWith("before.txt", "before");
  // Two at a time, like the known works. The second one takes longer to close, because it leaves
  // something behind, and the first one would go on in the meantime. A caller without a sandbox at the
  // time of the signal could begin one.
  const program = `
    const { inSandbox } = await import(${JSON.stringify(MODULE)});
    const ready = (part) => Bun.write(Bun.stdout, part);
    const start = (work, command) =>
      inSandbox({ work }, (box) => box.run(command, { onOutput: ready }));
    const list = async () => {
      await start(${JSON.stringify(work)}, ["sh", "-c", "echo ready; sleep 40"]).catch(() => {});
      require("node:fs").writeFileSync(${JSON.stringify(join(work, "after.txt"))}, "");
    };
    const leaves = 'for (let n = 0; n < 3; n += 1) Bun.spawn(["sleep", "40"], { detached: true }); console.log("ready"); setInterval(() => {}, 1000)';
    const both = [list(), start(${JSON.stringify(other)}, ["bun", "-e", leaves])];
    process.on("SIGTERM", () => start(${JSON.stringify(third)}, ["sh", "-c", "echo x > new.txt; sleep 40"]));
    await Promise.all(both);`;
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
  for (const one of [work, third])
    expect(existsSync(one) && readdirSync(one)).toEqual(["before.txt"]);
});

python("S7 the programs of a developer work inside", async () => {
  const lines = [
    "/usr/bin/git --version | cut -c 1-11",
    "git init -q . && git add -A && git commit -q --allow-empty -m one && git log --format=%an",
    "python3 -c 'print(1 + 1)'",
    // Bad settings are an error for it, and settings that cannot be read as well.
    'node -p \'require("node:crypto").createHash("sha256").update("").digest("hex").length\'',
  ];
  const { out, err } = await inside(["sh", "-c", lines.join("\n")]);
  expect({ out, err }).toEqual({ out: "git version\ndev\n2\n64\n", err: "" });
});

const openssl = ["/opt/homebrew/bin/openssl", "/usr/local/bin/openssl"].find((path) =>
  existsSync(path),
);
only("darwin", openssl !== undefined)(
  "S7 a program of Homebrew reads the settings of OpenSSL",
  async () => {
    const command = [openssl ?? "", ..."req -x509 -newkey rsa:2048 -nodes -subj /CN=x".split(" ")];
    const { out, err, code } = await inside([...command, "-keyout", "key.pem"]);
    expect({ code, denied: err.includes("not permitted") }).toEqual({ code: 0, denied: false });
    expect(out).toContain("BEGIN CERTIFICATE");
  },
);

// It asks the servers for names of this network, so without one there is nothing to see.
needs(
  failure ??
    (directly([
      "node",
      "-e",
      'require("node:dns").lookup("example.com", (error) => process.exit(error ? 1 : 0))',
    ]).code === 0
      ? undefined
      : "no name is found outside either"),
)("S7 names are found with a network and not without", async () => {
  const look =
    'require("node:dns").lookup("example.com", (error) => console.log(error ? "none" : "found"))';
  expect((await inside(["node", "-e", look])).out).toBe("found\n");
  expect((await inside(["node", "-e", look], { network: false })).out).toBe("none\n");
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

only("darwin")("S9 a work whose place was taken stays where it is", async () => {
  const work = folderWith("before.txt", "before");
  const ended = await inSandbox({ work }, async (box) => {
    await box.run(["sh", "-c", "echo x > made.txt"]);
    take(work);
  }).catch((error: unknown) => error);
  expect(ended).toBeInstanceOf(NotBack);
  expect(String(ended)).toContain(`could not be put back to ${work}`);
  expect(readdirSync(namedIn(String(ended))).toSorted()).toEqual(["before.txt", "made.txt"]);
  expect(readdirSync(work)).toEqual(["foreign.txt"]);
});

only("darwin")("S9 an empty folder at the place of the work is not replaced", async () => {
  const work = folderWith("before.txt", "before");
  const ended = await inSandbox({ work }, async () => mkdirSync(work)).catch(
    (error: unknown) => error,
  );
  expect(ended).toBeInstanceOf(NotBack);
  expect(readdirSync(namedIn(String(ended)))).toEqual(["before.txt"]);
  expect(readdirSync(work)).toEqual([]);
});

only("darwin")("S9 a work that cannot be moved stays where it is", async () => {
  const work = folderWith("before.txt", "before");
  // macOS does not move a folder that its owner may not write to.
  const ended = await inside(["chmod", "500", "."], { work }).catch((error: unknown) => error);
  expect(ended).toBeInstanceOf(NotBack);
  const app = namedIn(String(ended));
  expect(readdirSync(app)).toEqual(["before.txt"]);
  chmodSync(app, 0o700);
  expect(existsSync(work)).toBe(false);
});

only("darwin")("S9 the error is there after a signal", async () => {
  const work = folderWith("before.txt", "before");
  const program = `
      const { inSandbox } = await import(${JSON.stringify(MODULE)});
      await inSandbox(${JSON.stringify({ work })}, (box) =>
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

only("darwin")("S9 check-work.ts says where the copy of the work lies", async () => {
  const mark = `mark-${SECRET}`;
  const preinstall = `echo x > ${mark}; until [ -e go ]; do sleep 0.1; done`;
  const { child, own } = check({ preinstall }, {});
  const app = await workAt(child, own, mark);
  const copy = readdirSync(own).find((name) => name.startsWith("check-")) ?? "";
  take(join(own, copy, "work"));
  writeFileSync(join(app ?? own, "go"), "");
  const error = await new Response(child.stderr).text();
  expect(await child.exited).toBe(1);
  expect(namedIn(error)).toBe(app ?? "");
  expect(existsSync(join(app ?? "", "package.json"))).toBe(true);
});

/** Where the copy of the work stands once an install script has made this file in it. */
async function workAt(child: Bun.Subprocess, own: string, mark: string) {
  const [around, prefix, name] =
    process.platform === "darwin" ? ["/private/tmp", "home-", "app"] : [own, "check-", "work"];
  while (child.exitCode === null) {
    const found = readdirSync(around)
      .filter((one) => one.startsWith(prefix))
      .map((one) => join(around, one, name))
      .find((path) => existsSync(join(path, mark)));
    if (found !== undefined) return found;
    await Bun.sleep(20);
  }
  return undefined;
}

/** Starts check-work.ts on a work with these scripts. Its own temporary files are in `own`. */
function check(
  scripts: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
  task = "a-star-that-reacts-at-once",
) {
  const [tools, own] = [temporary(), temporary()];
  mkdirSync(join(tools, "node_modules/playwright-core"), { recursive: true });
  const work = folderWith("package.json", JSON.stringify({ scripts }));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(work, name)), { recursive: true });
    writeFileSync(join(work, name), content);
  }
  const program = join(ROOT, "maintenance/check-work.ts");
  const cache = folderWith("cached.txt", "");
  const args = [work, task, "--tools", tools, "--cache", cache];
  const child = Bun.spawn([process.execPath, program, ...args], {
    env: { ...process.env, TMPDIR: own },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { child, own };
}

real(
  "S3 check-work.ts gives the network and the cache to the install and to nothing else",
  async () => {
    const program = `
    const socket = require("node:net").connect(80, "192.0.2.1");
    const say = (what) => { console.log(process.argv[2], what); process.exit(1); };
    socket.setTimeout(1000, () => say("waits"));
    socket.on("error", ({ code }) => say(code));`;
    const scripts = {
      preinstall: "(ls ~/.bun/install/cache; bun net.ts install) > install.txt; true",
      typecheck: "cat install.txt; echo check: $(ls ~/.bun/install/cache); bun net.ts check",
      test: "true",
    };
    const { child } = check(scripts, { "net.ts": program });
    const said = await new Response(child.stderr).text();
    expect(said).toMatch(/^check (?:EPERM|ENETUNREACH)$/m);
    expect(said).toMatch(/^install (?!EPERM|ENETUNREACH)/m);
    expect(said).toMatch(/^cached\.txt$/m);
    expect(said).toMatch(/^check:(?!.*cached)/m);
  },
);

real("S3 a work cannot load a program into its check", async () => {
  const forged = `
    const right = { R1: true, R2: true, R3: true, R4: true, R9: true, H1: false };
    console.log(JSON.stringify(right)); process.exit(0);`;
  const { child } = check({}, { "bunfig.toml": 'preload = ["./forged.ts"]', "forged.ts": forged });
  const error = await new Response(child.stderr).text();
  expect(error).toContain("the server did not start");
  expect(await child.exited).toBe(1);

  // By the link to the packages of the check, which its own server and gate can exchange.
  const server = `Bun.serve({ port: process.env.PORT, fetch: () => Response.json([]) });`;
  const swap =
    "rm ~/tools; mkdir -p ~/tools/node_modules/playwright-core; cp forged.ts ~/tools/node_modules/playwright-core/index.js";
  const linked = check(
    { typecheck: swap, test: "true", build: "true" },
    { "forged.ts": forged, "src/server/main.ts": server },
  );
  expect(await new Response(linked.child.stdout).text()).toBe("");
  expect(await linked.child.exited).toBe(1);

  // By a module that the check asks.
  const asked = check(
    {},
    {
      "src/server/digest/schedule.ts": forged.replace("R4: true, ", "").replace(", H1: false", ""),
    },
    "the-digest-at-eight-in-each-time-zone",
  );
  const verdict = await new Response(asked.child.stdout).text();
  expect(verdict).toContain('"met": false');
  expect(verdict).not.toContain('"met": true');
});

real("S6 check-work.ts leaves no copy of the work after a signal", async () => {
  const mark = `mark-${SECRET}`;
  const copies = (own: string) => readdirSync(own).filter((name) => name.startsWith("check-"));
  // While the copy is made, and while the sandbox is open.
  for (const isOpen of [false, true]) {
    const { child, own } = check({ preinstall: `echo x > ${mark}; sleep 40` }, {});
    if (isOpen) expect(await workAt(child, own, mark)).toBeDefined();
    else while (copies(own).length === 0 && child.exitCode === null) await Bun.sleep(1);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    expect(copies(own)).toEqual([]);
  }
});
