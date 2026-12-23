/**
 * What the scripts of the topic security share: which powers the code of a
 * file uses, read from its text. Not a program of its own.
 *
 * Comments, strings, template text and regular expressions are not code and
 * do not count. The reading is a scan and not a proof: code that hides a
 * call, for example behind a computed name, is not seen here. Such code is
 * what `skill-audit.ts` reports as packed or built from text.
 */

import { blank, importsOf } from "../architecture/source.ts";

export const POWERS = ["writes", "starts", "network", "loads", "environment"] as const;
export type Power = (typeof POWERS)[number];

const CODE: Readonly<Record<Power, RegExp>> = {
  writes:
    /\b(?:write(?:File|v)?(?:Sync)?|appendFile(?:Sync)?|mkdir(?:Sync)?|mkdtemp(?:Sync)?|rm(?:dir)?(?:Sync)?|unlink(?:Sync)?|rename(?:Sync)?|copyFile(?:Sync)?|cp(?:Sync)?|symlink(?:Sync)?|link(?:Sync)?|chmod(?:Sync)?|truncate(?:Sync)?|createWriteStream)\s*\(/,
  starts: /\bBun\s*\.\s*(?:spawn(?:Sync)?|\$)|(?<![\w.$])\$`|\bnew\s+Worker\s*\(/,
  network:
    /=\s*(?:globalThis\s*\.\s*)?fetch\b|(?<![\w.$])(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\bglobalThis\s*\.\s*fetch\b|\bBun\s*\.\s*(?:fetch|connect|listen|serve|udpSocket)\b|\.goto\s*\(/,
  loads: /(?<![\w.$])(?:import|require)\s*\(\s*(?!["'])|\bcreateRequire\s*\(/,
  environment:
    /\b(?:process|Bun|import\s*\.\s*meta)\s*\.\s*env\b|\benv\b[^;{}]*\}\s*=\s*(?:process|Bun)\b/,
};

/** Modules whose import alone gives the power. */
const MODULES: Partial<Readonly<Record<Power, RegExp>>> = {
  starts: /^(?:node:)?(?:child_process|cluster|worker_threads)$|^bun:ffi$/,
  network: /^(?:node:)?(?:https?|http2|net|tls|dgram|dns)(?:\/promises)?$/,
  // Code from an address: nobody finds it in the folder.
  loads: /^(?:https?|data|file):/,
};

/** A function of `node:fs` that changes files, imported under another name. */
const RENAMED_WRITER =
  /\bimport\s*\{[^}]*\b(?:write|append|mkdir|mkdtemp|rm|unlink|rename|copyFile|cp|symlink|link|chmod|truncate|createWriteStream)\w*\s+as\s[^}]*\}\s*from\s*["'](?:node:)?fs(?:\/promises)?["']/;
/** `Bun.file` reads; these three calls on what it gives change the file. */
const CHANGES_BUN_FILE = /\.\s*(?:delete|unlink|writer)\s*\(/;

/** `process.stdout.write(...)` prints; it changes no file. */
const PRINTS = /\bprocess\s*\.\s*std(?:out|err)\s*\.\s*write\s*\(/g;

/** The powers the code of a file uses. */
export function powersOf(source: string): Set<Power> {
  const code = blank(source).replace(PRINTS, "");
  const modules = importsOf(source)
    .filter(({ typeOnly }) => !typeOnly)
    .map(({ specifier }) => specifier);
  const changesFiles =
    RENAMED_WRITER.test(blank(source, true)) ||
    (/\bBun\s*\.\s*file\b/.test(code) && CHANGES_BUN_FILE.test(code));
  return new Set(
    POWERS.filter(
      (power) =>
        (power === "writes" && changesFiles) ||
        CODE[power].test(code) ||
        modules.some((name) => MODULES[power]?.test(name) === true),
    ),
  );
}
