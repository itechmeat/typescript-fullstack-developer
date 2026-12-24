/**
 * What the audits of the topics vite, vitest, react and shadcn-base-ui share: the
 * workspace around a package, its packages, the version behind `catalog:`, and the
 * package that owns a file. Not a program of its own.
 *
 * The packages come from `workspaces` of package.json, the catalogs from its top level
 * and from `workspaces`. With pnpm both come from pnpm-workspace.yaml. That file beside
 * a lock file of Bun, or with another `packageManager`, is a leftover and is not read.
 * Not read: the catalogs of Yarn.
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { InputError, isRecord, readJson } from "../architecture/source.ts";

export interface Workspace {
  readonly root: string;
  /** Whether the workspace names this folder as a package. */
  readonly lists: (folder: string) => boolean;
  /** The folders of its packages, from the root, without the root itself. */
  readonly packages: () => string[];
  /** The version behind `catalog:` or `catalog:<name>`; any other range as it is. */
  readonly rangeOf: (name: string, range: string) => string;
}

function usesPnpm(root: string, { packageManager }: Record<string, unknown>): boolean {
  const has = (name: string): boolean => existsSync(join(root, name));
  if (!has("pnpm-workspace.yaml")) return false;
  if (typeof packageManager === "string") return packageManager.startsWith("pnpm@");
  return has("pnpm-lock.yaml") || !(has("bun.lock") || has("bun.lockb"));
}

function readSettings(path: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = Bun.YAML.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (value === null || value === undefined) return {};
  if (!isRecord(value)) throw new InputError(`${path} holds no settings`);
  return value;
}

/** The workspace whose root is this folder, or undefined. */
export function workspaceAt(root: string): Workspace | undefined {
  if (!existsSync(join(root, "package.json"))) return undefined;
  const manifest = readJson(join(root, "package.json"));
  const { workspaces } = manifest;
  const isPnpm = usesPnpm(root, manifest);
  const settings = isPnpm
    ? readSettings(join(root, "pnpm-workspace.yaml"))
    : isRecord(workspaces)
      ? workspaces
      : {};
  const holders = isPnpm ? [settings] : [settings, manifest];
  const hasCatalog = holders.some(({ catalog, catalogs }) => isRecord(catalog ?? catalogs));
  if (!isPnpm && workspaces === undefined && !hasCatalog) return undefined;

  const list = isPnpm || isRecord(workspaces) ? settings["packages"] : workspaces;
  const patterns = (Array.isArray(list) ? list : [])
    .filter((item): item is string => typeof item === "string")
    .map((item) => `${item.replace(/^(!?)\.\//, "$1").replace(/\/+$/, "")}/package.json`);
  const wanted = patterns.filter((pattern) => !pattern.startsWith("!"));
  const refused = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => new Bun.Glob(pattern.slice(1)));
  const isPackage = (file: string): boolean =>
    dirname(file) !== "." &&
    !file.split("/").includes("node_modules") &&
    !refused.some((glob) => glob.match(file));
  return {
    root,
    lists(folder) {
      const file = `${relative(root, folder).split("\\").join("/")}/package.json`;
      return isPackage(file) && wanted.some((pattern) => new Bun.Glob(pattern).match(file));
    },
    packages() {
      const files = wanted.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: root })]);
      const found = files.map((file) => file.split("\\").join("/")).filter(isPackage);
      return [...new Set(found.map((file) => dirname(file)))].toSorted();
    },
    rangeOf(name, range) {
      const catalog = /^catalog:(.*)$/.exec(range)?.[1]?.trim();
      if (catalog === undefined) return range;
      const isDefault = catalog === "" || catalog === "default";
      for (const holder of holders) {
        const named = isRecord(holder["catalogs"]) ? holder["catalogs"] : {};
        const lists = isDefault ? [holder["catalog"], named["default"]] : [named[catalog]];
        for (const entries of lists) {
          const version = isRecord(entries) ? entries[name] : undefined;
          if (typeof version === "string") return version;
        }
      }
      return range;
    },
  };
}

/** The folders above a folder, nearest first, up to the root of the repository. */
function foldersAbove(folder: string): string[] {
  const above = dirname(folder);
  if (above === folder || existsSync(join(folder, ".git"))) return [];
  return [above, ...foldersAbove(above)];
}

/** The workspace a package belongs to: the one it is the root of, or the one above that lists it. */
export function workspaceAround(folder: string): Workspace | undefined {
  const own = workspaceAt(folder);
  if (own !== undefined) return own;
  for (const above of foldersAbove(folder)) {
    const workspace = workspaceAt(above);
    if (workspace?.lists(folder) === true) return workspace;
  }
  return undefined;
}

const FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

/** The packages of a workspace that name one of these dependencies. */
export function packagesWith(workspace: Workspace, names: readonly string[]): string[] {
  return workspace.packages().filter((folder) => {
    const manifest = readJson(join(workspace.root, folder, "package.json"));
    return FIELDS.some((field) => {
      const list = manifest[field];
      return isRecord(list) && names.some((name) => name in list);
    });
  });
}

/** How a folder is written after `--root`, seen from the current folder. */
const asRoot = (path: string): string => relative(process.cwd(), path) || ".";

/**
 * The error for the root of a workspace where only the packages use a tool. Nothing
 * was checked, so it is an input error: no finding of the root, and no pass either.
 */
export function wrongFolder(
  script: string,
  tool: string,
  { root }: Workspace,
  folders: readonly string[],
): InputError {
  const commands = folders.map((folder) => `  ${script} --root ${asRoot(join(root, folder))}`);
  return new InputError(
    `nothing was checked: ${tool} is used by packages of this workspace, not by its root. Check each package:\n${commands.join("\n")}`,
  );
}

/**
 * The folder of the package that owns a file: the nearest package.json above it, up to
 * the root of the repository. One without a name and without dependencies, such as
 * `{ "type": "module" }`, only marks a folder and owns nothing.
 */
export function ownerOf(path: string): string | undefined {
  const isFolder = statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  return [...(isFolder ? [path] : []), ...foldersAbove(path)].find((folder) => {
    if (!existsSync(join(folder, "package.json"))) return false;
    const manifest = readJson(join(folder, "package.json"));
    return ["name", ...FIELDS].some((field) => manifest[field] !== undefined);
  });
}
