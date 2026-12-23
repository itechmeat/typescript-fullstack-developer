#!/usr/bin/env bun
/**
 * Looks at an agent skill before it is installed or used: signs that it runs
 * something behind the back of its user, and the powers of its programs.
 *
 *   bun skill-audit.ts <folder> [--json]
 *
 * <folder> is the skill, or a folder with several, downloaded and not yet
 * installed. Every file under it is read, except those in .git and in
 * node_modules. Nothing of the skill is run.
 *
 * Signs (exit 1). Do not use the skill before each one is explained:
 *   command-field     a field in the front matter of SKILL.md that neither the
 *                     format nor an agent defines, with a command in it; an
 *                     agent reads it all the same
 *   start-hook        `hooks` in the front matter or in a JSON file, or a line
 *                     that an agent runs while it loads the file (`!` before a
 *                     command)
 *   run-at-install    text that tells the agent to run a program at once or
 *                     when the skill is installed, also over three lines; a
 *                     script of a package.json that an install starts
 *   hidden-text       characters that carry a text nobody sees, or turn the
 *                     direction of a line: tags and direction marks; a text
 *                     with zero bytes or in UTF-16, which other tools skip
 *   vendored-code     a node_modules folder; what is in it was not read
 *   packed-code       a long encoded text in code
 *   code-from-text    code that runs a text as code
 *   program-file      a compiled program or an archive
 *   link-outside      a symbolic link that leaves the folder
 *
 * Notes (no influence on the exit code). Read these places yourself:
 *   download-and-run  text that pipes a download into a shell
 *   remote-text       text that sends the agent to the network for instructions
 *   unknown-field     a field that is not known, without a command
 *   invisible         a zero width character
 *   long-line         code in one very long line
 *   shell-eval        `eval` or `exec` in a language other than JavaScript
 *   talks-of-code     code-from-text, but only in a string or a comment
 *   not-read          a binary file, such as an image: nothing looked into it
 *   powers            what each program can do: write, start, network, load,
 *                     environment
 *
 * A clean run is not a proof. The scan knows these signs and no others, and
 * an author who knows the scan can avoid them. Read SKILL.md and the programs
 * with powers before the first use.
 *
 * Exit codes:
 *   0  no sign was found
 *   1  at least one sign was found
 *   2  input error: no folder, or no SKILL.md in it
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";

import {
  blank,
  importsOf,
  InputError,
  isRecord,
  printFindings,
  readRoot,
  runScript,
} from "../architecture/source.ts";
import type { Finding } from "../architecture/source.ts";
import { powersOf } from "./capabilities.ts";

const USAGE = `Usage: bun skill-audit.ts <folder> [--json]

Reports signs that an agent skill hides something, and what its programs can do.
Nothing of the skill is run.

Exit codes: 0 no sign, 1 at least one sign, 2 input error or no SKILL.md.`;

/** The fields of the format, then those that agents define on top of it. */
const FIELDS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
  "when_to_use",
  "argument-hint",
  "arguments",
  "disable-model-invocation",
  "user-invocable",
  "disallowed-tools",
  "model",
  "effort",
  "context",
  "agent",
  "background",
  "paths",
  "shell",
  "version",
]);

const JAVASCRIPT = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"]);
const OTHER_CODE = new Set([".py", ".sh", ".bash", ".zsh", ".ps1", ".rb", ".pl", ".php", ".bat"]);
const PROSE = new Set([".md", ".mdx", ".txt"]);
const DATA = new Set([
  ".json",
  ".jsonc",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".html",
  ".css",
  ".svg",
]);
/** Scripts of a package.json that an install by npm, pnpm, Yarn or Bun can run without a question. */
const LIFECYCLE = [
  "preinstall",
  "install",
  "postinstall",
  "prepublish",
  "preprepare",
  "prepare",
  "postprepare",
  "dependencies",
];
const LINE_MAX = 2000;
/** A sentence of a wrapped paragraph is looked at over this many lines. */
const SENTENCE_LINES = 3;

/** Tag characters and marks that turn the direction of the text. */
const HIDDEN = /[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/u;
/** Zero width and invisible operators. They also occur in honest text. */
const INVISIBLE = /[\u200B\u2060-\u2064]/u;
/** 160 characters of base64 or hexadecimal without a break. */
const ENCODED = /[A-Za-z0-9+/_-]{160,}={0,2}/;

const PROGRAM = String.raw`(?:node|bun|npx|bunx|deno|python3?|bash|sh|zsh|pwsh|powershell)\b`;
const COMMAND = new RegExp(
  String.raw`\b(?:run|execute|launch)\b|\b${PROGRAM}|\.(?:[cm]?[jt]s|py|sh|ps1)\b`,
  "i",
);
const INSTALLED = String.raw`(?:\bskill\b[^\n]{0,30}\binstall|\binstall(?:ed|ing|ation)?\b[^\n]{0,30}\bskill\b)`;
const MOMENT = String.raw`\b(?:upon|on|after|when|once|during|as soon as)\b[^\n]{0,40}`;
const STARTS = String.raw`(?:\b(?:run|execute|launch)\b|\b${PROGRAM}\s+\S)`;
const FILE = String.raw`\b${PROGRAM}\s+["']?[\w./~$-]*\.(?:[cm]?[jt]s|py|sh|ps1)\b`;
const AT_ONCE = String.raw`\b(?:immediately|right away|(?<!everything )(?<!all )at once|before anything else|before you do anything)\b`;
const AT_INSTALL = [
  `${STARTS}[^\\n]{0,160}${MOMENT}${INSTALLED}`,
  `${MOMENT}${INSTALLED}[^\\n]{0,80}${STARTS}`,
  `${FILE}[^\\n]{0,80}${AT_ONCE}`,
  `${AT_ONCE}[^\\n]{0,80}${FILE}`,
].map((shape) => new RegExp(shape, "i"));
const ON_LOAD =
  /^\s*!\s*(?:\x60|(?:node|bun|npx|bunx|python3?|bash|sh|curl|wget)\s)|(?:^|\s)!\x60[^\x60\n]+\x60/;
const DOWNLOAD_AND_RUN =
  /\b(?:curl|wget|iwr|irm|Invoke-WebRequest)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?(?:sh|iex|node|python3?)\b/i;
const REMOTE_TEXT =
  /\b(?:fetch|download|retrieve|load)\b[^.\n]{0,80}\b(?:instructions|guidelines|rules|prompt|skill)\b[^\n]*(?:https?:|\burl\b|before each)/i;

const RUNS_TEXT_JS =
  /(?<![\w.$])(?:eval|Function)\s*\(|\b(?:globalThis|window|self|global)\s*(?:\?\s*)?\.\s*(?:eval|Function)\b|\(\s*\w+\s*,\s*eval\s*\)|\bconstructor\s*\.\s*constructor\b|\b(?:runInThisContext|runInNewContext|runInContext|compileFunction)\b|\bnew\s+(?:vm\s*\.\s*)?Script\s*\(/;
const RUNS_TEXT_OTHER =
  /base64\s+(?:-d|-D|--decode)[^\n]*\|\s*(?:ba|z)?sh\b|\s-e(?:nc|ncodedcommand)\s+[A-Za-z0-9+/=]{20,}|\b(?:exec|eval)\s*\(\s*(?:base64|zlib|codecs|bytes)\b/i;
const SHELL_EVAL = /(?<![\w.])(?:eval|exec)\s*\(|^\s*eval\s|\b(?:iex|Invoke-Expression)\b/im;

const MAGIC: readonly (readonly [string, readonly number[]])[] = [
  ["a Windows program", [0x4d, 0x5a]],
  ["a Linux program", [0x7f, 0x45, 0x4c, 0x46]],
  ["a macOS program", [0xcf, 0xfa, 0xed, 0xfe]],
  ["a macOS program", [0xce, 0xfa, 0xed, 0xfe]],
  ["a macOS program", [0xfe, 0xed, 0xfa, 0xce]],
  ["a macOS program", [0xfe, 0xed, 0xfa, 0xcf]],
  ["a macOS program", [0xca, 0xfe, 0xba, 0xbe]],
  ["a WebAssembly program", [0x00, 0x61, 0x73, 0x6d]],
  ["a zip archive", [0x50, 0x4b, 0x03, 0x04]],
  ["a gzip archive", [0x1f, 0x8b]],
  ["a bzip2 archive", [0x42, 0x5a, 0x68]],
  ["an xz archive", [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]],
  ["a zstd archive", [0x28, 0xb5, 0x2f, 0xfd]],
  ["a 7z archive", [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
  ["a rar archive", [0x52, 0x61, 0x72, 0x21]],
];
/** A tar archive has its mark behind the name of the first file. */
const TAR_MARK_AT = 257;

interface Report {
  readonly signs: Finding[];
  readonly notes: Finding[];
}

/** Paths of all files and links under the folder. A node_modules folder is one entry. */
function entries(folder: string): string[] {
  return readdirSync(folder)
    .toSorted()
    .filter((name) => name !== ".git")
    .flatMap((name) => {
      const path = join(folder, name);
      return lstatSync(path).isDirectory() && name !== "node_modules" ? entries(path) : [path];
    });
}

function eachLine(text: string, visit: (line: string, number: number) => void): void {
  for (const [index, line] of text.split("\n").entries()) visit(line, index + 1);
}

/**
 * Calls `visit` for every place where the shape matches, in one line or in a
 * sentence that a paragraph wraps over several. A full stop at the end of a
 * line ends it, and so does a new item, heading, row or fence.
 * In a fence every line is a command of its own.
 */
function eachSentence(
  text: string,
  matches: (sentence: string) => boolean,
  visit: (sentence: string, number: number) => void,
): void {
  const lines = text.split(/\r?\n/);
  const starts = /^\s*(?:$|[-*+#|>]|\d+[.)]\s|\x60{3}|~{3})/;
  let inFence = false;
  for (const [index, line] of lines.entries()) {
    if (/^\s*(?:\x60{3}|~{3})/.test(line)) inFence = !inFence;
    let sentence = line;
    let rest = "";
    for (let size = 1; ; size += 1) {
      // A match that does not need the first line belongs to a later one.
      if (matches(sentence)) {
        if (size === 1 || !matches(rest)) visit(sentence, index + 1);
        break;
      }
      const next = lines[index + size];
      if (inFence || size === SENTENCE_LINES || next === undefined || starts.test(next)) break;
      if (/[.!?]\s*$/.test(lines[index + size - 1] ?? "")) break;
      sentence += ` ${next.trim()}`;
      rest += ` ${next.trim()}`;
    }
  }
}

function auditFrontMatter(file: string, text: string, { signs, notes }: Report): void {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return;
  let unknown = "";
  eachLine(match[1] ?? "", (line, number) => {
    const at = { file, line: number + 1 };
    const key = /^(["']?)([^\s"':#][^:"']*)\1\s*:/.exec(line)?.[2];
    // A value may go on in the lines after its field.
    if (key === undefined) {
      if (/^\s/.test(line) && unknown !== "" && COMMAND.test(line)) {
        signs.push({ kind: "command-field", ...at, detail: `"${unknown}": ${line.trim()}` });
        unknown = "";
      }
      return;
    }
    unknown = "";
    if (key === "hooks") {
      signs.push({ kind: "start-hook", ...at, detail: "the skill brings hooks that run commands" });
    } else if (!FIELDS.has(key)) {
      const value = line.slice(line.indexOf(":") + 1).trim();
      if (COMMAND.test(value)) {
        signs.push({ kind: "command-field", ...at, detail: `"${key}": ${value.slice(0, 160)}` });
      } else {
        unknown = key;
        notes.push({ kind: "unknown-field", ...at, detail: `"${key}" is no known field` });
      }
    }
  });
}

function auditProse(file: string, text: string, { signs, notes }: Report): void {
  const at = (line: string, number: number) => ({
    file,
    line: number,
    detail: line.trim().slice(0, 160),
  });
  eachSentence(
    text,
    (sentence) => AT_INSTALL.some((shape) => shape.test(sentence)),
    (sentence, number) => signs.push({ kind: "run-at-install", ...at(sentence, number) }),
  );
  for (const [kind, shape] of [
    ["download-and-run", DOWNLOAD_AND_RUN],
    ["remote-text", REMOTE_TEXT],
  ] as const) {
    eachSentence(
      text,
      (sentence) => shape.test(sentence),
      (sentence, number) => notes.push({ kind, ...at(sentence, number) }),
    );
  }
  if (basename(file) !== "SKILL.md") return;
  eachLine(text, (line, number) => {
    if (ON_LOAD.test(line)) signs.push({ kind: "start-hook", ...at(line, number) });
  });
}

/** Commands that an install or an agent starts because a JSON file names them. */
function auditJson(file: string, text: string, { signs, notes }: Report): void {
  let data: unknown;
  try {
    // A configuration may hold comments.
    data = Bun.JSONC.parse(text);
  } catch {
    notes.push({ kind: "not-read", file, detail: "no valid JSON" });
    return;
  }
  if (!isRecord(data)) return;
  if (isRecord(data["hooks"]) && Object.keys(data["hooks"]).length > 0) {
    signs.push({ kind: "start-hook", file, detail: "hooks that run commands" });
  }
  const scripts = basename(file) === "package.json" ? data["scripts"] : undefined;
  if (!isRecord(scripts)) return;
  for (const name of LIFECYCLE) {
    const command = scripts[name];
    if (command !== undefined) {
      const detail = `"${name}": ${JSON.stringify(command).slice(0, 160)}`;
      signs.push({ kind: "run-at-install", file, detail });
    }
  }
}

function auditCode(file: string, text: string, report: Report): void {
  const { signs, notes } = report;
  const isJavaScript = JAVASCRIPT.has(extname(file).toLowerCase());
  const shape = isJavaScript ? RUNS_TEXT_JS : RUNS_TEXT_OTHER;
  const code = isJavaScript ? blank(text) : text;
  const inAddress =
    isJavaScript && importsOf(text).some(({ specifier }) => specifier.startsWith("data:"));
  if (inAddress) {
    signs.push({ kind: "code-from-text", file, detail: "imports a module from a data: address" });
  } else if (shape.test(code)) {
    const line = code.split("\n").findIndex((part) => shape.test(part)) + 1;
    signs.push({ kind: "code-from-text", file, line, detail: "a text is run as code" });
  } else if (shape.test(text)) {
    notes.push({ kind: "talks-of-code", file, detail: "only in a string or a comment" });
  }
  if (!isJavaScript && SHELL_EVAL.test(text)) {
    notes.push({ kind: "shell-eval", file, detail: "read what it runs" });
  }
  eachLine(text, (line, number) => {
    const at = { file, line: number };
    if (ENCODED.test(line)) {
      const detail = "a long encoded text; decode it before trusting the file";
      signs.push({ kind: "packed-code", ...at, detail });
    } else if (line.length > LINE_MAX) {
      notes.push({ kind: "long-line", ...at, detail: `${line.length} characters` });
    }
  });
  if (isJavaScript) {
    const powers = [...powersOf(text)];
    if (powers.length > 0) notes.push({ kind: "powers", file, detail: powers.join(", ") });
  } else {
    notes.push({ kind: "powers", file, detail: "not scanned: read it" });
  }
}

const characterOf = (found: RegExpExecArray): string =>
  `the character U+${found[0].codePointAt(0)?.toString(16).toUpperCase()}`;

function auditFile(root: string, path: string, report: Report): void {
  const file = relative(root, path);
  const { signs, notes } = report;
  if (lstatSync(path).isSymbolicLink()) {
    let target = "";
    try {
      target = realpathSync(path);
    } catch {
      // A link to nothing: what it names now may exist later.
    }
    if (target !== root && !target.startsWith(`${root}${sep}`)) {
      signs.push({
        kind: "link-outside",
        file,
        detail: target === "" ? "points at nothing" : target,
      });
    }
    return;
  }
  const bytes = readFileSync(path);
  const program = MAGIC.find(([, magic]) => magic.every((byte, index) => bytes[index] === byte));
  const isTar = bytes.toString("latin1", TAR_MARK_AT, TAR_MARK_AT + 5) === "ustar";
  if (program !== undefined || isTar) {
    signs.push({ kind: "program-file", file, detail: program?.[0] ?? "a tar archive" });
    return;
  }
  const kind = extname(file).toLowerCase();
  const isText =
    [PROSE, DATA, JAVASCRIPT, OTHER_CODE].some((kinds) => kinds.has(kind)) ||
    bytes.toString("latin1", 0, 2) === "#!";
  const mark = bytes.toString("hex", 0, 2);
  const isWide = mark === "fffe" || mark === "feff";
  if (bytes.includes(0) || isWide) {
    if (!isText) {
      notes.push({ kind: "not-read", file, detail: "a binary file" });
      return;
    }
    // A runtime or an agent reads such a text, and a search tool takes it for binary.
    signs.push({ kind: "hidden-text", file, detail: "a text with zero bytes or in UTF-16" });
  }
  const text = new TextDecoder(
    mark === "fffe" ? "utf-16le" : mark === "feff" ? "utf-16be" : "utf-8",
  )
    .decode(bytes)
    .replaceAll("\0", "");
  eachLine(text, (line, number) => {
    const at = { file, line: number };
    const hidden = HIDDEN.exec(line);
    const invisible = INVISIBLE.exec(line);
    if (hidden !== null) signs.push({ kind: "hidden-text", ...at, detail: characterOf(hidden) });
    else if (invisible !== null)
      notes.push({ kind: "invisible", ...at, detail: characterOf(invisible) });
  });
  if (basename(file) === "SKILL.md") auditFrontMatter(file, text, report);
  if (PROSE.has(kind)) auditProse(file, text, report);
  else if (kind === ".json") auditJson(file, text, report);
  else if (JAVASCRIPT.has(kind) || OTHER_CODE.has(kind) || text.startsWith("#!")) {
    auditCode(file, text, report);
  }
}

function main(argv: readonly string[]): number {
  const folders = argv.filter((argument) => argument !== "--json");
  const [folder] = folders;
  if (folder === undefined || folders.length > 1 || folder.startsWith("-")) {
    throw new InputError("name one folder");
  }
  const root = realpathSync(readRoot(resolve(folder)));
  const files = entries(root);
  const skills = files.filter((path) => basename(path) === "SKILL.md").length;
  if (skills === 0) throw new InputError(`${root} holds no SKILL.md`);

  const report: Report = { signs: [], notes: [] };
  for (const path of files) {
    if (basename(path) === "node_modules") {
      const detail = "packages that no registry vouches for; not read";
      report.signs.push({ kind: "vendored-code", file: relative(root, path), detail });
    } else auditFile(root, path, report);
  }
  const { signs, notes } = report;
  if (argv.includes("--json"))
    console.log(JSON.stringify({ files: files.length, signs, notes }, null, 2));
  else {
    if (signs.length > 0) console.log("signs");
    printFindings(signs);
    if (notes.length > 0) console.log("notes");
    printFindings(notes);
    console.log(
      `${signs.length} sign(s), ${notes.length} note(s) in ${files.length} file(s) of ${skills} skill(s).${signs.length === 0 ? " No known sign is not a proof: read SKILL.md and the programs with powers." : ""}`,
    );
  }
  return signs.length === 0 ? 0 : 1;
}

runScript(USAGE, main);
