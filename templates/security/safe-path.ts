/**
 * Template: a file whose name came from outside (a download, an upload, an
 * entry of an archive). Place it at `src/safe-path.ts`.
 *
 * `join(root, "../../etc/passwd")` leaves the folder, and so does
 * `resolve(root, "/etc/passwd")`. A test with `startsWith(root)` also accepts
 * the neighbour `/srv/files-private` of `/srv/files`, and no test of the text
 * sees a symbolic link. Better still: store files under an id that the server
 * made, keep the name of the user as data, and this function has no caller.
 *
 * Checked on Linux. On Windows a name can also mean a device (`NUL`) or a
 * stream of a file (`a:b`), and this function does not look for them: there
 * only names that the server made reach the disk.
 */

import { lstat, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";

/** Compares whole parts and the exact letters: `relative` takes `Files` and `files` for one folder on Windows. */
const isInside = (root: string, path: string): boolean =>
  path !== root && path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * For writing: the real path of `name` under `root`, or null when it is not inside. For a
 * file that does not exist yet, its folder must exist.
 */
export async function pathInside(root: string, name: string): Promise<string | null> {
  if (name.includes("\0")) return null;
  const path = resolve(root, name);
  if (!isInside(resolve(root), path)) return null;
  try {
    const realRoot = await realpath(root);
    const real = await realpath(path).catch(async () => {
      // Nothing is there, or a link to nothing: writing through that link would leave the root.
      const isLink = await lstat(path).then(
        () => true,
        () => false,
      );
      if (isLink) throw new Error("a link to nothing");
      return join(await realpath(dirname(path)), basename(path));
    });
    return isInside(realRoot, real) ? real : null;
  } catch {
    return null;
  }
}

/**
 * For reading: the real path of a regular file under `root`, or null for
 * everything else: outside, missing, a folder, a name that is too long. The
 * caller answers null with 404.
 */
export async function fileInside(root: string, name: string): Promise<string | null> {
  const path = await pathInside(root, name);
  if (path === null) return null;
  const found = await stat(path).catch(() => null);
  return found?.isFile() === true ? path : null;
}
