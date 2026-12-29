/**
 * For maintainers of the skill: the sandbox in which eval-agent.ts starts an agent or a judge and
 * check-work.ts starts the code of a finished work. One description says what is visible, what can
 * be written and whether there is a network. Two small translators below it speak to the system:
 * bubblewrap (`bwrap`) on Linux and `sandbox-exec` on macOS. Another system, or a missing program,
 * is an input error. Nothing ever runs without a sandbox.
 *
 * Each sandbox has a home folder of its own, `/tmp/home-XXXXXX`, at the same path inside and
 * outside. It is gone afterwards. In it:
 *
 *   app                   the work. Its real path would tell the task, the model and the side.
 *   tmp                   the folder for temporary files, TMPDIR
 *   .local/bin            links to the programs, the first folder of PATH
 *   .bun/install/cache    a link to the cache of Bun that all runs share
 *   .cache/ms-playwright  a link to the browsers of Playwright
 *   <name>                a link for each folder that the caller shows
 *
 * The target of a link is visible at its real place, read-only but for the cache. The home folders
 * of the users, the folders for temporary files and what else `hides` names are not visible. The
 * rest of the system is visible and read-only.
 *
 * What is promised on both systems:
 *   - a hidden place cannot be read, and nothing but the home, the work, the cache and the folders
 *     named as `writable` can be written;
 *   - without a network no other computer can be reached, also not by name;
 *   - a process outside cannot be ended from inside;
 *   - when the program ends, at the time limit and on SIGTERM, SIGINT or SIGHUP, all that it
 *     started is ended, the work is back at its place and the home is removed.
 *
 * What differs:
 *   - Linux mounts the work into the home. macOS has no such mounts, so the folder is moved there
 *     and moved back at the end. It has to be on the volume of /tmp. The home is removed only when
 *     the work is back. When its place is taken in the meantime, or it cannot be moved, nothing is
 *     deleted or overwritten and a `NotBack` names the folder where it lies. When this program is
 *     killed by SIGKILL, the work stays in /tmp/home-XXXXXX/app.
 *   - On Linux the real path of the work stands in the table of mounts (/proc) for whoever looks there.
 *   - On Linux /tmp is empty and can be written. On macOS writing there is not permitted.
 *   - Without a network, Linux has a loopback of its own. macOS shares it: the servers of this
 *     computer can be reached, on localhost and on its other addresses. Its rules know no smaller
 *     circle.
 *   - Linux ends what is left with its process namespace. On macOS it is looked for by the home in
 *     its environment and by its working folder. A program of the system that was started in a
 *     session of its own with the working folder / has neither sign and stays.
 *   - A hidden entry of a writable folder is empty on Linux and denied on macOS.
 *   - Services of macOS hand out data that is not in a visible file. The Keychain, the clipboard,
 *     the preferences of the user and the command lines of other programs are closed.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { constants, homedir } from "node:os";
import { dirname, join } from "node:path";

import { InputError } from "./run-evals.ts";

/** The work could not be put back to its place. The message says where it lies now. */
export class NotBack extends Error {}

/** What a caller wants to have in the sandbox. */
export interface Plan {
  readonly work: string;
  /** The cache of Bun, made when it is missing. */
  readonly cache: string;
  /** A program beside Bun, Node.js and what stands beside Node.js. */
  readonly program?: string;
  /** Folders that are shown read-only, by the name of their link in the home. */
  readonly links?: Readonly<Record<string, string>>;
  /** Folders that can be written at their own place. */
  readonly writable?: readonly string[];
  /** Entries of the writable folders that cannot be read. */
  readonly hidden?: readonly string[];
}

export interface RunOptions {
  /** Beside the environment that every program gets. It is never a part of the command line. */
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: Blob;
  /** The time limit. A program that reaches it is ended and has the exit code 124. */
  readonly seconds?: number;
  readonly network?: boolean;
  /** Gets each part of the output as it arrives, with 1 for stdout and 2 for stderr. */
  readonly onOutput?: (part: Uint8Array, from: 1 | 2) => unknown;
}

export interface Ran {
  readonly out: string;
  readonly err: string;
  readonly code: number;
}

export interface Box {
  readonly home: string;
  /** Where the work stands inside. */
  readonly app: string;
  /** The whole command as the system gets it. */
  readonly command: (command: readonly string[], network?: boolean) => string[];
  /** One program at a time. What it leaves behind is ended before the next one. */
  readonly run: (command: readonly string[], options?: RunOptions) => Promise<Ran>;
}

/** The description that the translators get. All paths are real paths. */
interface View {
  readonly home: string;
  readonly app: string;
  readonly work: string;
  readonly shown: readonly string[];
  readonly writable: readonly string[];
  readonly hidden: readonly string[];
  readonly network: boolean;
}

interface System {
  readonly program: string;
  readonly hides: () => string[];
  /** The browsers of Playwright below the home folder of the user. */
  readonly browsers: string;
  /** The arguments of the program, before the command. */
  readonly wrap: (view: View) => string[];
  /** Puts the work into the home and returns the way back. */
  readonly place: (work: string, app: string) => () => void;
  /** The processes that still belong to a home. */
  readonly leftovers: (home: string) => Promise<number[]>;
}

const kind = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const TMP = realpathSync("/tmp");

const linux: System = {
  program: "bwrap",
  hides: () => [realpathSync(homedir()), TMP, "/run/user"].filter((path) => existsSync(path)),
  browsers: ".cache/ms-playwright",
  // The order counts: a later mount lies over an earlier one.
  wrap: (view) => [
    ..."--ro-bind / / --dev /dev --proc /proc".split(" "),
    ...linux.hides().flatMap((path) => ["--tmpfs", path]),
    ...view.shown.flatMap((path) => ["--ro-bind", path, path]),
    ...view.writable.flatMap((path) => ["--bind", path, path]),
    ...view.hidden.flatMap((path) =>
      kind(path)?.isDirectory() === true ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path],
    ),
    "--bind",
    view.work,
    view.app,
    "--chdir",
    view.app,
    "--unshare-pid",
    "--die-with-parent",
    ...(view.network ? [] : ["--unshare-net"]),
  ],
  place: (_work, app) => {
    mkdirSync(app);
    return () => {};
  },
  leftovers: () => Promise.resolve([]),
};

const said = async (command: readonly string[]): Promise<string> =>
  // Not in the folder of the work, or it would find itself there.
  new Response(Bun.spawn([...command], { cwd: "/", stderr: "ignore" }).stdout).text();

/** Rules of the profile of macOS, one for each value. */
const quoted = (rule: string, values: readonly string[]): string =>
  values.map((value) => `(${rule} ${JSON.stringify(value)})`).join(" ");

/** Services of macOS that would hand out what the files do not. */
const SERVICES = [
  // The Keychain.
  "com.apple.SecurityServer",
  "com.apple.securityd.xpc",
  // The clipboard.
  "com.apple.pasteboard.1",
  // The preferences of all programs of the user.
  "com.apple.cfprefsd.agent",
  "com.apple.cfprefsd.daemon",
];

const macos: System = {
  program: "sandbox-exec",
  hides: () => [
    "/Users",
    "/Volumes",
    "/private/tmp",
    "/private/var/folders",
    "/private/var/tmp",
    "/Library/Keychains",
    // The data and the settings of what Homebrew installed, such as databases and tunnels.
    "/opt/homebrew/var",
    "/opt/homebrew/etc",
    "/usr/local/var",
    "/usr/local/etc",
  ],
  browsers: "Library/Caches/ms-playwright",
  // The last rule that matches wins.
  wrap: (view) => {
    const own = Bun.spawnSync(["/usr/bin/getconf", "DARWIN_USER_TEMP_DIR"]).stdout.toString();
    const temporary = realpathSync(own.trim());
    const sockets = `(allow network-outbound (remote unix-socket ${quoted("subpath", [view.home])}))`;
    return [
      "-p",
      [
        "(version 1)",
        "(allow default)",
        `(deny file-read* file-write* ${quoted("subpath", macos.hides())})`,
        '(deny file-write* (subpath "/"))',
        '(allow file-write* (subpath "/dev"))',
        // git and python3 of the system are starters that keep a small cache there.
        `(allow file-read* file-write* ${quoted("prefix", [join(temporary, "xcrun_db")])})`,
        `(allow file-read* ${quoted("subpath", [...view.shown, ...view.writable])})`,
        `(allow file-write* ${quoted("subpath", view.writable)})`,
        `(allow file-read-metadata ${quoted("literal", [temporary])} ${quoted("path-ancestors", [temporary, ...view.shown, ...view.writable])})`,
        ...(view.hidden.length === 0
          ? []
          : [`(deny file-read* file-write* ${quoted("subpath", view.hidden)})`]),
        // Programs outside: no signal and no start through a service.
        "(deny signal) (allow signal (target same-sandbox))",
        "(deny job-creation) (deny appleevent-send) (deny lsopen)",
        `(deny mach-lookup ${quoted("global-name", SERVICES)})`,
        // The command line and the folder of another process can name a run. `pgrep` shows them all the same.
        "(deny process-info*) (allow process-info* (target same-sandbox))",
        '(deny sysctl-read (sysctl-name-prefix "kern.proc"))',
        '(deny process-exec (literal "/usr/bin/pgrep"))',
        // A socket of a service, such as the one of Docker, is a way out.
        ...(view.network
          ? [
              "(deny network-outbound (remote unix-socket))",
              '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
            ]
          : ["(deny network-outbound)", '(allow network-outbound (remote ip "localhost:*"))']),
        sockets,
      ].join("\n"),
    ];
  },
  place: (work, app) => {
    try {
      renameSync(work, app);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EXDEV")) throw error;
      throw new InputError(
        `${work} has to be on the volume of /tmp, it cannot be moved from there`,
      );
    }
    return () => {
      try {
        // The agent can have taken the right to write from its home.
        chmodSync(dirname(app), 0o700);
        // A folder that is not empty is never replaced: the system refuses that. The agent can have
        // removed its own folder, or have put a link to another place there.
        if (kind(app)?.isDirectory() === true) renameSync(app, work);
        else mkdirSync(work);
      } catch (error) {
        const lies = kind(app) === undefined ? dirname(app) : app;
        throw new NotBack(
          `the work could not be put back to ${work} (${String(error)}). Nothing was deleted, it lies in ${lies}`,
        );
      }
    };
  },
  leftovers: async (home) => {
    const uid = String(process.getuid?.());
    const [environments, folders] = await Promise.all([
      // Shows the environment of Bun and Node.js, not that of the programs of the system.
      said(["/bin/ps", "-axEww", "-o", "pid=,command="]),
      said(["/usr/sbin/lsof", "-a", "-u", uid, "-d", "cwd", "-Fpn"]),
    ]);
    const found = environments
      .split("\n")
      .filter((line) => line.includes(`HOME=${home}`))
      .map((line) => Number.parseInt(line, 10));
    let pid = Number.NaN;
    for (const line of folders.split("\n"))
      if (line.startsWith("p")) pid = Number(line.slice(1));
      else if (`${line}/`.startsWith(`n${home}/`)) found.push(pid);
    return [...new Set(found)].filter((one) => Number.isInteger(one) && one > 1);
  },
};

const SYSTEMS: Partial<Record<NodeJS.Platform, System>> = { linux, darwin: macos };

/** What this system can do. Anything but a system with its program is an input error. */
export function systemOf(platform: NodeJS.Platform = process.platform): System {
  const system = SYSTEMS[platform];
  if (system === undefined)
    throw new InputError(`there is no sandbox for ${platform}, only for Linux and macOS`);
  if (Bun.which(system.program) === null)
    throw new InputError(`${system.program} is not installed, so there is no sandbox`);
  return system;
}

const within = (path: string, folder: string): boolean => `${path}/`.startsWith(`${folder}/`);

/** Whether a real path is in a place that nobody inside can see. */
export const isHidden = (path: string): boolean =>
  systemOf()
    .hides()
    .some((hidden) => within(path, hidden));

/** The real files of the programs, by their names inside. */
function programsOf(more: string | undefined): Map<string, string> {
  // `node` in PATH can be a starter of a version manager, which reads the real home folder.
  const asked = Bun.which("node") && Bun.spawnSync(["node", "-p", "process.execPath"]);
  if (!asked || asked.exitCode !== 0) throw new InputError("node is not installed");
  const node = realpathSync(asked.stdout.toString().trim());
  // The `bun` in PATH can be a starter as well.
  const bun = realpathSync(process.execPath);
  const found = new Map([
    ["bun", bun],
    ["bunx", bun],
    ["node", node],
  ]);
  for (const name of ["npm", "npx", "corepack", "pnpm"]) {
    const path = join(dirname(node), name);
    if (existsSync(path)) found.set(name, realpathSync(path));
  }
  if (more !== undefined) {
    const path = Bun.which(more);
    if (path === null) throw new InputError(`${more} is not installed`);
    found.set(more, realpathSync(path));
  }
  return found;
}

/**
 * What has to be visible of a program: with packages of Node.js the root of that version. A root
 * that is the home folder of the user or stands directly in it, such as ~/.local, holds much more
 * than that, so only its packages are shown.
 */
function partOf(file: string, user: string): string {
  const [root = file, inside] = file.split("/lib/node_modules/");
  const wide = inside !== undefined && (root === user || dirname(root) === user);
  return wide ? join(root, "lib/node_modules") : root;
}

/** Reads a stream to its end or until it is cancelled. */
function reading(from: ReadableStream<Uint8Array>, pass: (part: Uint8Array) => unknown) {
  const reader = from.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const read = async () => {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      text += decoder.decode(part.value, { stream: true });
      await pass(part.value);
    }
  };
  return { ended: read(), text: () => text, cancel: () => reader.cancel() };
}

function killed(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // It has ended by itself.
  }
}

function removed(home: string): void {
  const remove = () => rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  try {
    remove();
  } catch {
    // A folder without the right to write in it, such as the caches of some tools.
    Bun.spawnSync(["chmod", "-R", "u+rwX", home]);
    remove();
  }
}

/** The ends of all sandboxes that are open now. A signal has to wait for each of them. */
const open = new Set<() => Promise<void>>();
const SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
let leaving = false;

/** After a signal a caller gets no answer any more, so it starts nothing new. */
const never = () => new Promise<never>(() => {});

function leave(signal: NodeJS.Signals): void {
  leaving = true;
  void Promise.allSettled([...open].map((close) => close())).then((ends) => {
    for (const { reason } of ends.filter((end) => end.status === "rejected"))
      console.error(reason instanceof Error ? reason.message : String(reason));
    process.exit(128 + constants.signals[signal]);
  });
}

/** Makes a sandbox around a work, gives it to `use` and closes it, whatever happens there. */
export async function inSandbox<Result>(
  plan: Plan,
  use: (box: Box) => Promise<Result>,
): Promise<Result> {
  if (leaving) await never();
  const system = systemOf();
  const wrapper = Bun.which(system.program) ?? system.program;
  const programs = programsOf(plan.program);
  const work = realpathSync(plan.work);
  mkdirSync(plan.cache, { recursive: true });
  const cache = realpathSync(plan.cache);
  const browsers = process.env["PLAYWRIGHT_BROWSERS_PATH"] ?? join(homedir(), system.browsers);
  const folders = Object.entries({
    ...plan.links,
    ...(existsSync(browsers) ? { ".cache/ms-playwright": browsers } : {}),
  }).map(([name, path]) => [name, realpathSync(path)] as const);
  const user = realpathSync(homedir());
  const shown = [
    ...new Set([
      ...[...programs.values()].map((file) => partOf(file, user)),
      ...folders.map(([, path]) => path),
    ]),
  ].filter(isHidden);
  const writable = [cache, ...(plan.writable ?? []).map((path) => realpathSync(path))];
  const whole = [...shown, ...writable].find((path) => within(user, path));
  if (whole !== undefined)
    throw new InputError(`${whole} holds the whole home folder, it cannot be shown in a sandbox`);
  const hidden = (plan.hidden ?? []).filter((path) => existsSync(path));
  // A link cannot be covered, only its target can.
  const link = hidden.find((path) => !isHidden(realpathSync(path)));
  if (link !== undefined) throw new InputError(`${link} leads to a place that stays visible`);

  const home = mkdtempSync(join(TMP, "home-"));
  const app = join(home, "app");
  const env = {
    HOME: home,
    PATH: `${home}/.local/bin:/usr/local/bin:/usr/bin:/bin`,
    TERM: "dumb",
    LANG: "C.UTF-8",
    TMPDIR: join(home, "tmp"),
    PLAYWRIGHT_BROWSERS_PATH: join(home, ".cache/ms-playwright"),
    GIT_AUTHOR_NAME: "dev",
    GIT_AUTHOR_EMAIL: "dev@example.com",
    GIT_COMMITTER_NAME: "dev",
    GIT_COMMITTER_EMAIL: "dev@example.com",
  };
  /** A shell of the user that stands in the folder of the work is not ours to end. */
  let before: ReadonlySet<number> = new Set();
  let back: (() => void) | undefined;
  let main: Bun.Subprocess | undefined;
  let closing: Promise<void> | undefined;

  const endMain = () => {
    if (main === undefined) return;
    killed(-main.pid);
    main.kill("SIGKILL");
  };
  const clear = async () => {
    endMain();
    for (let round = 0; round < 10; round += 1) {
      const left = (await system.leftovers(home)).filter(
        (pid) => !before.has(pid) && pid !== process.pid,
      );
      if (left.length === 0) return;
      for (const pid of left) killed(pid);
      await Bun.sleep(50);
    }
    console.error(`something that was started in ${home} does not end`);
  };
  const close = () =>
    (closing ??= (async () => {
      try {
        // A search that fails is no reason to leave the work where it is.
        await clear().catch(console.error);
        // When this fails the home stays, because the work is in it.
        back?.();
        removed(home);
      } finally {
        open.delete(close);
        if (open.size === 0) for (const signal of SIGNALS) process.off(signal, leave);
      }
    })());

  const command: Box["command"] = (inside, network = true) => [
    wrapper,
    ...system.wrap({
      home,
      app,
      work,
      shown,
      writable: [home, ...writable],
      hidden: hidden.filter((path) => kind(path)?.isSymbolicLink() !== true),
      network,
    }),
    ...inside,
  ];
  const run: Box["run"] = async (inside, options = {}) => {
    if (closing !== undefined) throw new Error("the sandbox is closed");
    // A session of its own, so that all of it can be ended. The output goes through pipes that are
    // read here: what is left behind cannot hold the output of this program open, and Node.js does
    // not start when its output is a file in a hidden place.
    const child = Bun.spawn(command(inside, options.network), {
      cwd: app,
      env: { ...env, ...options.env },
      detached: true,
      stdin: options.input ?? "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    main = child;
    let late = false;
    const limit =
      options.seconds === undefined
        ? undefined
        : setTimeout(() => {
            late = true;
            endMain();
          }, options.seconds * 1000);
    const out = reading(child.stdout, (part) => options.onOutput?.(part, 1));
    const err = reading(child.stderr, (part) => options.onOutput?.(part, 2));
    // Nobody reads our output any more, so there is nothing to go on for.
    const both = Promise.all([out.ended, err.ended]);
    both.catch(endMain);
    const code = await child.exited;
    clearTimeout(limit);
    await clear();
    // Its number can belong to another process from now on.
    main = undefined;
    // What could not be found can still hold a pipe.
    const patience = setTimeout(() => void Promise.all([out.cancel(), err.cancel()]), 5000);
    await both.finally(() => clearTimeout(patience));
    return { out: out.text(), err: err.text(), code: late ? 124 : code };
  };

  if (open.size === 0) for (const signal of SIGNALS) process.on(signal, leave);
  open.add(close);
  try {
    mkdirSync(join(home, "tmp"));
    for (const [name, target] of [
      ...[...programs].map(([program, path]) => [`.local/bin/${program}`, path] as const),
      [".bun/install/cache", cache] as const,
      ...folders,
    ]) {
      mkdirSync(dirname(join(home, name)), { recursive: true });
      symlinkSync(target, join(home, name));
    }
    back = system.place(work, app);
    before = new Set(await system.leftovers(home));
    return await use({ home, app, command, run });
  } finally {
    await close();
    if (leaving) await never();
  }
}
