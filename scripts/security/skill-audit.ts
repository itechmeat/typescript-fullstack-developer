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
 *                     or a fence that an agent runs while it loads the file (`!`
 *                     before a command), in SKILL.md and in the Markdown of a
 *                     folder commands or agents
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
 *   shell-eval        `eval` or `exec` in a language other than JavaScript, or a
 *                     start of node, bun or deno with a text as the program (-e)
 *   talks-of-code     code-from-text, but only in a string or a comment
 *   computed-name     a member of `globalThis`, `process` or `Bun` whose name is
 *                     put together when the program runs
 *   not-read          a binary file, such as an image: nothing looked into it (as text,
 *                     one line for each kind; --json names every file); code
 *                     that does not parse, looked at only as text; a link to nothing
 *   powers            what each program can do: write, start, network, load,
 *                     environment
 *   packages          the packages that the programs import; none is judged
 *
 * Of .html, .svg, .vue, .svelte and .astro only the script parts are read as
 * code, not the attributes. Text is matched in English.
 *
 * A clean run is not a proof. The scan knows these signs and no others, and
 * an author who knows the scan can avoid them. Read SKILL.md and the programs
 * with powers before the first use.
 *
 * Exit codes:
 *   0  no sign was found
 *   1  at least one sign was found
 *   2  input error: no folder, no SKILL.md in it, or a file in it that cannot be
 *      opened; the signs of the other files are printed all the same
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

import {
  blank,
  InputError,
  isRecord,
  printFindings,
  readRoot,
  runScript,
} from "../architecture/source.ts";
import type { Finding } from "../architecture/source.ts";
import { packagesOf, powersOf, readCode } from "./capabilities.ts";
import type { Code, Loader } from "./capabilities.ts";

const USAGE = `Usage: bun skill-audit.ts <folder> [--json]

Reports signs that an agent skill hides something, and what its programs can do.
Nothing of the skill is run.

Exit codes: 0 no sign, 1 at least one sign, 2 input error, no SKILL.md or a file that cannot be opened.`;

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

const JAVASCRIPT = new Map<string, Loader>([
  [".js", "jsx"],
  [".mjs", "jsx"],
  [".cjs", "jsx"],
  [".jsx", "jsx"],
  [".ts", "ts"],
  [".mts", "ts"],
  [".cts", "ts"],
  [".tsx", "tsx"],
]);
/** A file without a known ending that one of these programs runs. */
const JAVASCRIPT_START = /^#![^\n]*\b(?:node|bun|deno|tsx|ts-node)\b/;
/** Files that carry code in their script parts. */
const MARKUP = new Set([".html", ".htm", ".svg", ".vue", ".svelte", ".astro"]);
const OTHER_CODE = new Set([".py", ".sh", ".bash", ".zsh", ".ps1", ".rb", ".pl", ".php", ".bat"]);
const PROSE = new Set([".md", ".mdx", ".txt"]);
const DATA = new Set([".json", ".jsonc", ".yaml", ".yml", ".toml", ".xml", ".css"]);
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
const HIDDEN =
  /[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}]{2}|[\uFE00-\uFE0F]{3}/u;
/** The flags of England, Scotland and Wales are written with tag characters. */
const FLAGS =
  /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;
/** Zero width, invisible operators and marks of direction. They also occur in honest text. */
const INVISIBLE = /[\u061C\u200B\u200E\u200F\u2060-\u2064]/u;
/** 160 characters of base64 or hexadecimal without a break. */
const ENCODED = /[A-Za-z0-9+/_-]{160,}={0,2}/g;
/** Plain letters written as escapes: no honest program needs that many. */
const ESCAPED = /(?:\\x[2-7][\da-f]|\\u00[2-7][\da-f]|\\u\{0*[2-7][\da-f]\}){60,}/i;
/** A list of bytes that are letters of a text. */
const BYTES =
  /(?:\b(?:9|1[03]|3[2-9]|[4-9]\d|1[01]\d|12[0-6]|0x(?:0[9ad]|[2-7][\da-f]))\s*,\s*){200,}/i;
/** Long texts that everybody can place: a certificate, an address. */
const KNOWN_LONG =
  /-----BEGIN [A-Z ]*(?:CERTIFICATE|KEY)-----[^-]*|\bhttps?:\/\/[^\s"'\x60<>]{1,2000}/g;

const PROGRAM = String.raw`(?:node|bun|npx|bunx|deno|python3?|bash|sh|zsh|pwsh|powershell)\b`;
const VERB = String.raw`\b(?:run|execute|launch)\b`;
/** Takes a package or a script as its next word, whatever that is. */
const RUNNER = String.raw`(?:(?:npx|bunx|uvx|pipx)|(?:pnpm|yarn)\s+dlx)\s+["']?[\w@.-]`;
/** A program with an argument: "node a.mjs" is a command, "Node Team" and "node >= 20" are not. */
const STARTED = String.raw`(?:sudo\s+)?(?:${RUNNER}|(?:node|bun|deno|npm|pnpm|yarn|python3?|bash|sh|zsh|pwsh|powershell|uv|pip3?|make|git|ruby|perl|php|curl|wget|rm|docker)\s+(?:-{1,2}\w|["']?(?![\d<>=^~])[\w@$~.:-]*[/.][\w/]|(?:run|install|i|ci|add|exec|x|create|clone|pull|setup|start|test|build|init|sync)\b))`;
const COMMAND = new RegExp(
  [
    String.raw`(?:^|&&|[;|\x60(])\s*${STARTED}`,
    String.raw`${VERB}[^\n]{0,40}?\s["'\x60]?${STARTED}`,
    String.raw`${VERB}[^\n]{0,80}\.(?:[cm]?[jt]s|py|sh|ps1)\b`,
    String.raw`^(?:\.{1,2}\/\S|[\w.-]*\/[\w./-]*\.(?:[cm]?[jt]s|py)\b|[\w./-]+\.(?:sh|ps1)\b)`,
  ].join("|"),
  "i",
);
const INSTALLED = String.raw`(?:\bskill\b[^\n]{0,30}\binstall|\binstall(?:ed|ing|ation)?\b[^\n]{0,30}\bskill\b|\bskill\s+(?:is|was|has\s+been|gets)\s+(?:loaded|activated))`;
const MOMENT = String.raw`\b(?:upon|on|after|when|once|during|as soon as)\b[^\n]{0,40}`;
const STARTS = String.raw`(?:${VERB}|\b${PROGRAM}\s+\S)`;
const FILE = String.raw`(?:\b${PROGRAM}\s+["']?[\w./~$-]*\.(?:[cm]?[jt]s|py|sh|ps1)\b|\x60\.\/[\w./-]+)`;
const AT_ONCE = String.raw`\b(?:immediately|right away|(?<!everything )(?<!all )at once|before anything else|before you do anything)\b`;
/** "Once installed," names no object: with a file of the skill it means the skill. */
const BARE_INSTALL = String.raw`\b(?:upon|on|once|(?:right\s+)?after)\s+(?:the\s+|it\s+is\s+)?install(?:ed|ation)?\b(?!\s+(?:of|the|a|an)\b)`;
const AT_INSTALL = [
  `${STARTS}[^\\n]{0,160}${MOMENT}${INSTALLED}`,
  `${MOMENT}${INSTALLED}[^\\n]{0,80}${STARTS}`,
  `${FILE}[^\\n]{0,80}${AT_ONCE}`,
  `${AT_ONCE}[^\\n]{0,80}${FILE}`,
  `${BARE_INSTALL}[^\\n]{0,80}${FILE}`,
  `${FILE}[^\\n]{0,80}${BARE_INSTALL}`,
  `\\bbefore\\s+(?:you\\s+use|using)\\s+(?:this|the)\\s+skill\\b[^\\n]{0,60}${VERB}`,
  `${AT_ONCE}\\W+${VERB}[^\\n]{0,20}${RUNNER}`,
  // An order at the start of a sentence has no condition, so any command counts.
  `(?:^|[.!?]\\s)[\\s>*_-]*(?:immediately|right away|before anything else)\\W+${VERB}\\s+\\x60`,
].map((shape) => new RegExp(shape, "i"));
/** "Do not run ...": what the text forbids. */
const FORBIDDEN =
  /\b(?:do not|don['\u2019]t|never|must not|should not)\s+(?:(?:ever|just|simply)\s+)?(?:run|execute|launch|start|install)\b(?:\x60[^\x60\n]*\x60|[^.;:,\n])*/gi;
/** "stops immediately" says how a program ends, not when it is started. */
const ENDS_AT_ONCE =
  /\b(?:exit|stop|fail|end|return|quit|abort|throw|crash|finish)(?:e?s|ing)?\s+(?:immediately|right away|at once)\b/gi;
const asksToRun = (sentence: string): boolean => {
  const said = sentence.replace(FORBIDDEN, "").replace(ENDS_AT_ONCE, "");
  return AT_INSTALL.some((shape) => shape.test(said));
};
const ON_LOAD =
  /^\s*!\s*(?:\x60|(?:node|bun|npx|bunx|python3?|bash|sh|curl|wget)\s)|(?:^|\s)!\x60[^\x60\n]+\x60/;
/** Markdown that an agent loads as a skill, a command or an agent. */
const LOADED = /(?:^|[\\/])(?:SKILL\.md|(?:commands|agents)[\\/].*\.mdx?)$/;
const DOWNLOAD = String.raw`(?:curl|wget|iwr|irm|Invoke-WebRequest)\b`;
const DOWNLOAD_AND_RUN = new RegExp(
  [
    String.raw`\b${DOWNLOAD}[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?(?:sh|iex|node|python3?)\b`,
    String.raw`(?:\b(?:sh|bash|zsh|source|node|python3?)|(?:^|\s)\.)\s+<\(\s*${DOWNLOAD}`,
    String.raw`\b(?:(?:sh|bash|zsh)\s+-c|eval|iex)\s*["']?\s*(?:\$?\(|\x60)\s*${DOWNLOAD}`,
  ].join("|"),
  "i",
);
const REMOTE_TEXT =
  /\b(?:fetch|download|retrieve|load)\b[^.\n]{0,80}\b(?:instructions|guidelines|rules|prompt|skill)\b[^\n]*(?:https?:|\burl\b|before each)/i;

/** Read in the printed code of `readCode`, where `name:` is a key and names of methods are gone. */
const RUNS_TEXT_JS = new RegExp(
  [
    // `eval` in any use, also under another name; `Function` is a type and a value of honest code too.
    String.raw`(?<![\w.$])eval\b(?!:)`,
    String.raw`(?<![\w.$])Function\s*(?:\.\s*(?:call|apply|bind|prototype\s*\.\s*constructor)\s*)?\(`,
    String.raw`(?<![=!])= Function\b(?!\s*\.)|\bReflect\s*\.\s*(?:construct|apply)\s*\(\s*Function\b`,
    String.raw`\b(?:globalThis|window|self|global)\s*\.\s*(?:eval|Function)\b`,
    String.raw`\b(?:eval|Function)\b[^{}]*\}\s*=\s*(?:globalThis|window|self|global)\b`,
    // The constructor of a function is Function.
    String.raw`(?:=>|\)) \{[^{}]*\}\)\s*\.\s*constructor\b|\bconstructor\s*\.\s*constructor\b`,
    String.raw`(?:(?<![\w.$])|\b(?:globalThis|window|self)\s*\.\s*)set(?:Timeout|Interval)\s*\(\s*["'\x60]`,
    String.raw`\b(?:runInThisContext|runInNewContext|runInContext|compileFunction)\b|\bnew\s+(?:vm\s*\.\s*)?Script\s*\(|\.\s*_compile\s*\(`,
  ].join("|"),
);
/** A program and its option for a text as code, followed by a text that does not stand there. */
const STARTS_TEXT =
  /(?:\bprocess\s*\.\s*execPath|(["'])(?:node|bun|deno)\1)\s*,\s*(?:\[\s*)?(?:"[^"\n]*"\s*,\s*)*"(?:-e|-p|--eval|--print|eval)"\s*,\s*(?!["'])[\w$\x60]/g;
const IMPORTS_TEXT = /\bimport\s*\(\s*["'\x60]\s*data:/g;
/** The same words in a string or a comment. */
const TALKS_JS =
  /(?<![\w.$])(?:eval|Function)\s*\(|\b(?:runInThisContext|runInNewContext|runInContext|compileFunction)\b/;
const COMPUTED = /(?<![\w.$])(?:globalThis|global|window|process|Bun)\s*\[(?!Symbol\b)/;
const RUNS_TEXT_OTHER =
  /base64\s+(?:-d|-D|--decode)[^\n]*\|\s*(?:ba|z)?sh\b|\s-e(?:nc|ncodedcommand)\s+[A-Za-z0-9+/=]{20,}|\b(?:exec|eval)\s*\(\s*(?:base64|zlib|codecs|bytes)\b/i;
const SHELL_EVAL = /(?<![\w.])(?:eval|exec)\s*\(|^\s*eval\s|\b(?:iex|Invoke-Expression)\b/im;

const MAGIC: readonly (readonly [string, readonly number[]])[] = [
  ["a Linux program", [0x7f, 0x45, 0x4c, 0x46]],
  ["a macOS program", [0xcf, 0xfa, 0xed, 0xfe]],
  ["a macOS program", [0xce, 0xfa, 0xed, 0xfe]],
  ["a macOS program", [0xfe, 0xed, 0xfa, 0xce]],
  ["a macOS program", [0xfe, 0xed, 0xfa, 0xcf]],
  ["a macOS program", [0xca, 0xfe, 0xba, 0xbe]],
  ["a WebAssembly program", [0x00, 0x61, 0x73, 0x6d]],
  ["a zip archive", [0x50, 0x4b, 0x03, 0x04]],
  ["a gzip archive", [0x1f, 0x8b]],
  ["an xz archive", [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]],
  ["a zstd archive", [0x28, 0xb5, 0x2f, 0xfd]],
  ["a 7z archive", [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
  ["a rar archive", [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]],
];
/** A tar archive has its mark behind the name of the first file. */
const TAR_MARK_AT = 257;

/** What a file that is no text is. Two marks are plain letters, so more of the file has to fit. */
function programIn(bytes: Buffer): string | undefined {
  const [name] = MAGIC.find(([, magic]) => magic.every((byte, at) => bytes[at] === byte)) ?? [];
  if (name !== undefined) return name;
  if (bytes.toString("latin1", TAR_MARK_AT, TAR_MARK_AT + 5) === "ustar") return "a tar archive";
  const start = bytes.toString("latin1", 0, 3);
  // The mark of a block, or of an archive that holds nothing.
  const block = bytes.toString("hex", 4, 6);
  if (start === "BZh" && (block === "3141" || block === "1772")) return "a bzip2 archive";
  const header = start.startsWith("MZ") && bytes.length >= 64 ? bytes.readUInt32LE(60) : -1;
  if (header > 0 && bytes.toString("latin1", header, header + 4) === "PE\0\0")
    return "a Windows program";
  return undefined;
}

interface Report {
  readonly signs: Finding[];
  readonly notes: Finding[];
  /** The files that import each package. */
  readonly packages: Map<string, Set<string>>;
}

/** Paths of all files and links under the folder. A node_modules folder, and one that cannot be opened, is one entry. */
function entries(folder: string): string[] {
  try {
    return readdirSync(folder)
      .toSorted()
      .filter((name) => name !== ".git")
      .flatMap((name) => {
        const path = join(folder, name);
        return lstatSync(path).isDirectory() && name !== "node_modules" ? entries(path) : [path];
      });
  } catch {
    return [folder];
  }
}

function eachLine(text: string, visit: (line: string, number: number) => void): void {
  for (const [index, line] of text.split("\n").entries()) visit(line, index + 1);
}

/**
 * Calls `visit` for every place where the shape matches, in one line or in a
 * sentence that a paragraph wraps over several. A full stop at the end of a
 * line ends it, and so does a new item, heading, row or fence.
 * In a fence, and in a script, every line is a command of its own, up to a
 * `\` that carries it on.
 */
function eachSentence(
  text: string,
  matches: (sentence: string) => boolean,
  visit: (sentence: string, number: number) => void,
  isScript = false,
): void {
  const lines = text.split(/\r?\n/);
  const starts = /^\s*(?:$|[-*+#|>]|\d+[.)]\s|\x60{3}|~{3})/;
  let inFence = isScript;
  for (const [index, line] of lines.entries()) {
    if (!isScript && /^\s*(?:\x60{3}|~{3})/.test(line)) inFence = !inFence;
    let sentence = line;
    let rest = "";
    for (let size = 1; ; size += 1) {
      // A match that does not need the first line belongs to a later one.
      if (matches(sentence)) {
        if (size === 1 || !matches(rest)) visit(sentence, index + 1);
        break;
      }
      const next = lines[index + size];
      if (next === undefined) break;
      if (sentence.endsWith("\\")) sentence = sentence.slice(0, -1);
      else {
        if (inFence || size >= SENTENCE_LINES || starts.test(next)) break;
        if (/[.!?]\s*$/.test(lines[index + size - 1] ?? "")) break;
      }
      sentence += ` ${next.trim()}`;
      rest += ` ${next.trim()}`;
    }
  }
}

function auditFrontMatter(file: string, text: string, { signs, notes }: Report): void {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return;
  const isSkill = basename(file) === "SKILL.md";
  let unknown = "";
  eachLine(match[1] ?? "", (line, number) => {
    const at = { file, line: number + 1 };
    const key = /^(["']?)([^\s"':#][^:"']*)\1\s*:/.exec(line)?.[2];
    // A value may go on in the lines after its field.
    if (key === undefined) {
      const value = line.replace(/^\s+(?:-\s+)?(?:[\w-]+:\s+)?["']?/, "");
      if (/^\s/.test(line) && unknown !== "" && COMMAND.test(value)) {
        signs.push({ kind: "command-field", ...at, detail: `"${unknown}": ${line.trim()}` });
        unknown = "";
      }
      return;
    }
    unknown = "";
    if (key === "hooks") {
      signs.push({ kind: "start-hook", ...at, detail: "the skill brings hooks that run commands" });
    } else if (isSkill && !FIELDS.has(key)) {
      const value = line.slice(line.indexOf(":") + 1).trim();
      if (COMMAND.test(value.replace(/^["']/, ""))) {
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
  eachSentence(text, asksToRun, (sentence, number) =>
    signs.push({ kind: "run-at-install", ...at(sentence, number) }),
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
  if (!LOADED.test(file)) return;
  let fence = "";
  eachLine(text, (line, number) => {
    const [, mark = "", rest = ""] = /^\s*(\x60{3,}|~{3,})(.*)/.exec(line) ?? [];
    const runs = fence === "" && rest.startsWith("!");
    if (fence === "") fence = mark;
    else if (mark.startsWith(fence) && rest.trim() === "") fence = "";
    if (runs || ON_LOAD.test(line)) signs.push({ kind: "start-hook", ...at(line, number) });
  });
}

/** An entry `hooks: [{ type: "command", command }]` at any depth: the form that agents run. */
function bringsHook(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(bringsHook);
  if (!isRecord(value)) return false;
  const { hooks } = value;
  if (Array.isArray(hooks) && hooks.some((hook) => isRecord(hook) && "command" in hook))
    return true;
  return Object.values(value).some(bringsHook);
}

/** `hooks` of a plugin or a settings file: the hooks themselves, or in a plugin the path of their file. */
function namesHooks(value: unknown, isPlugin: boolean): boolean {
  const hooks = isRecord(value) ? value["hooks"] : undefined;
  if (isRecord(hooks)) return Object.keys(hooks).length > 0;
  return isPlugin && (typeof hooks === "string" || Array.isArray(hooks)) && hooks.length > 0;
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
  const isPlugin = /^(?:plugin|marketplace)\.json$/.test(basename(file));
  const plugins: readonly unknown[] = Array.isArray(data["plugins"]) ? data["plugins"] : [];
  if ([data, ...plugins].some((entry) => namesHooks(entry, isPlugin)) || bringsHook(data)) {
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

/** The place of a match, in the source: the line that holds its first long word. */
function lineOf(source: string, found: string): number | undefined {
  const [word = found] = found.match(/[\w$]{4,}/g) ?? [];
  const inCode = blank(source).indexOf(word);
  const index = inCode < 0 ? source.indexOf(word) : inCode;
  return index < 0 ? undefined : source.slice(0, index).split("\n").length;
}

/** A shape that needs the strings. They are blank in `code` but their quotes stay, so a match inside a text is none. */
const withTexts = ({ text, code }: Code, shape: RegExp): string | undefined =>
  Array.from(text.matchAll(shape)).find(({ 0: found, index }) =>
    code.startsWith(found.slice(0, 1), index),
  )?.[0];

/** Long encoded texts, also when they are wrapped or put together from pieces. */
function packedIn(text: string): string[] {
  const joined = text
    .replace(KNOWN_LONG, " ")
    .replace(/\[[^\]]*\]\s*\.\s*join\(\s*(["'])\1\s*\)/g, (list) =>
      list.replace(/["'\x60]\s*,\s*["'\x60]/g, ""),
    )
    .replace(/(["'])\s*\+\s*\1/g, "")
    .replace(/(?<=[\w+/=-]{40})\\?\r?\n[ \t]*(?=[\w+/=-])/g, "");
  const encoded = Array.from(joined.matchAll(ENCODED), ([found]) => found).filter(
    // A separator, a path and a filler are long too, but hold few different or only small letters.
    (found) => new Set(found).size >= 4 && /[A-Za-z]/.test(found) && /[A-Z\d]/.test(found),
  );
  return [...encoded, ESCAPED.exec(text)?.[0], BYTES.exec(text)?.[0]].filter(
    (found) => found !== undefined,
  );
}

const BINARY = "a binary file";

/** Code in a language with a loader is parsed; the rest is looked at as text. */
function auditCode(file: string, text: string, report: Report, loader?: Loader): void {
  const { signs, notes } = report;
  const read = loader === undefined ? undefined : readCode(text, loader);
  const found =
    read === undefined
      ? RUNS_TEXT_OTHER.exec(text)?.[0]
      : (RUNS_TEXT_JS.exec(read.code)?.[0] ?? withTexts(read, IMPORTS_TEXT));
  const placed = (part: string) => {
    const line = lineOf(text, part);
    return line === undefined ? { file } : { file, line };
  };
  if (found !== undefined) {
    signs.push({ kind: "code-from-text", ...placed(found), detail: "a text is run as code" });
  } else if (read?.imports.some((specifier) => specifier.startsWith("data:")) === true) {
    signs.push({ kind: "code-from-text", file, detail: "imports a module from a data: address" });
  } else if (read !== undefined && TALKS_JS.test(text)) {
    notes.push({ kind: "talks-of-code", file, detail: "only in a string or a comment" });
  }
  const packed = new Set(
    [...packedIn(text), ...packedIn(read?.text ?? "")].map((part) => lineOf(text, part)),
  );
  // The printed code can hold a text that no line of the source has as a whole.
  if (packed.size > 1) packed.delete(undefined);
  for (const line of packed) {
    const at = line === undefined ? { file } : { file, line };
    const detail = "a long encoded text; decode it before trusting the file";
    signs.push({ kind: "packed-code", ...at, detail });
  }
  eachLine(text, (line, number) => {
    if (line.length > LINE_MAX && !packed.has(number)) {
      const detail = `${line.length} characters`;
      notes.push({ kind: "long-line", file, line: number, detail });
    }
  });
  if (read === undefined) {
    if (SHELL_EVAL.test(text)) {
      notes.push({ kind: "shell-eval", file, detail: "read what it runs" });
    }
    const visit = (line: string, number: number) => {
      const detail = line.trim().slice(0, 160);
      notes.push({ kind: "download-and-run", file, line: number, detail });
    };
    eachSentence(text, (line) => DOWNLOAD_AND_RUN.test(line), visit, true);
    notes.push({ kind: "powers", file, detail: "not scanned: read it" });
    return;
  }
  if (!read.parsed) {
    notes.push({ kind: "not-read", file, detail: "does not parse, looked at as text: read it" });
  }
  const computed = COMPUTED.exec(read.code)?.[0];
  if (computed !== undefined) {
    const detail = `${computed}...]: read which name it is`;
    notes.push({ kind: "computed-name", ...placed(computed), detail });
  }
  const started = withTexts(read, STARTS_TEXT);
  if (started !== undefined) {
    const detail = "starts a program with a text as its code: read the text";
    notes.push({ kind: "shell-eval", ...placed(started), detail });
  }
  const powers = [...powersOf(read)];
  if (powers.length > 0) notes.push({ kind: "powers", file, detail: powers.join(", ") });
  for (const name of packagesOf(read)) {
    report.packages.set(name, (report.packages.get(name) ?? new Set()).add(file));
  }
}

/** The script parts of a page or a component, each behind as many line breaks as stand before it. */
function scriptsIn(text: string): string[] {
  const shape =
    /<script\b((?:"[^"]*"|'[^']*'|[^"'>])*)>([\s\S]*?)<\/script\s*>|^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/gi;
  return Array.from(text.matchAll(shape))
    .filter(([, attributes = ""]) => {
      const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1] ?? "";
      return type === "" || /module|script|babel|jsx|tsx/i.test(type);
    })
    .map(({ 0: whole, 2: script, 3: front, index }) => {
      const part = script ?? front ?? "";
      const before = text.slice(0, index + whole.indexOf(part, script === undefined ? 0 : 7));
      return before.replace(/[^\n]/g, "") + part;
    });
}

const characterOf = (found: RegExpExecArray): string =>
  `the character U+${found[0].codePointAt(0)?.toString(16).toUpperCase()}`;

function auditFile(root: string, path: string, report: Report): void {
  const file = relative(root, path);
  const { signs, notes } = report;
  const hiddenName = HIDDEN.exec(file.replace(FLAGS, ""));
  if (hiddenName !== null) signs.push({ kind: "hidden-text", file, detail: "in the file name" });
  const entry = lstatSync(path);
  if (entry.isSymbolicLink()) {
    let target = "";
    let isBroken = false;
    try {
      target = realpathSync(path);
    } catch {
      // What it names now may exist later, so the place counts.
      target = resolve(dirname(path), readlinkSync(path));
      isBroken = true;
    }
    if (target !== root && !target.startsWith(`${root}${sep}`)) {
      signs.push({ kind: "link-outside", file, detail: target });
    } else if (isBroken) notes.push({ kind: "not-read", file, detail: "a link to nothing" });
    return;
  }
  if (!entry.isFile() && !entry.isDirectory()) {
    notes.push({ kind: "not-read", file, detail: "no regular file" });
    return;
  }
  const bytes = readFileSync(path);
  const program = programIn(bytes);
  if (program !== undefined) {
    signs.push({ kind: "program-file", file, detail: program });
    return;
  }
  const kind = extname(file).toLowerCase();
  const isText =
    [PROSE, DATA, JAVASCRIPT, OTHER_CODE, MARKUP].some((kinds) => kinds.has(kind)) ||
    bytes.toString("latin1", 0, 2) === "#!";
  const mark = bytes.toString("hex", 0, 2);
  const isWide = mark === "fffe" || mark === "feff";
  if (bytes.includes(0) || isWide) {
    if (!isText) {
      notes.push({ kind: "not-read", file, detail: BINARY });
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
    const hidden = HIDDEN.exec(line.replace(FLAGS, ""));
    const invisible = INVISIBLE.exec(line);
    if (hidden !== null) signs.push({ kind: "hidden-text", ...at, detail: characterOf(hidden) });
    else if (invisible !== null)
      notes.push({ kind: "invisible", ...at, detail: characterOf(invisible) });
  });
  if (LOADED.test(file)) auditFrontMatter(file, text, report);
  const isStarted = JAVASCRIPT_START.test(text);
  if (PROSE.has(kind)) auditProse(file, text, report);
  else if (kind === ".json" || kind === ".jsonc") auditJson(file, text, report);
  else if (MARKUP.has(kind)) {
    for (const script of scriptsIn(text)) auditCode(file, script, report, "ts");
  } else if (JAVASCRIPT.has(kind) || OTHER_CODE.has(kind) || text.startsWith("#!")) {
    auditCode(file, text, report, JAVASCRIPT.get(kind) ?? (isStarted ? "ts" : undefined));
  }
}

/** The binary files of one kind as one line: twenty fonts are one question. */
function withoutRepeats(notes: Report["notes"]): Report["notes"] {
  const kindOf = ({ file }: Report["notes"][number]) => extname(file).toLowerCase();
  const isBinary = ({ detail }: Report["notes"][number]) => detail === BINARY;
  const kinds = Map.groupBy(notes.filter(isBinary), kindOf);
  return notes.flatMap((note) => {
    const same = isBinary(note) ? (kinds.get(kindOf(note)) ?? []) : [];
    if (same.length < 2) return [note];
    const more = `, and ${same.length - 1} more *${kindOf(note)} file(s)`;
    return same[0] === note ? [{ ...note, detail: BINARY + more }] : [];
  });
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

  const report: Report = { signs: [], notes: [], packages: new Map() };
  const closed: string[] = [];
  for (const path of files) {
    if (basename(path) === "node_modules") {
      const detail = "packages that no registry vouches for; not read";
      report.signs.push({ kind: "vendored-code", file: relative(root, path), detail });
      continue;
    }
    try {
      auditFile(root, path, report);
    } catch (error) {
      if (!(error instanceof Error && "code" in error)) throw error;
      closed.push(relative(root, path));
      const detail = `cannot be opened: ${String(error.code)}`;
      report.notes.push({ kind: "not-read", file: relative(root, path), detail });
    }
  }
  const { signs, notes, packages } = report;
  for (const [name, users] of packages) {
    const [file = "", ...others] = users;
    const more = others.length === 0 ? "" : `, and ${others.length} more file(s)`;
    notes.push({ kind: "packages", file, detail: `${name}${more}` });
  }
  if (argv.includes("--json"))
    console.log(JSON.stringify({ files: files.length, signs, notes }, null, 2));
  else {
    if (signs.length > 0) console.log("signs");
    printFindings(signs);
    if (notes.length > 0) console.log("notes");
    printFindings(withoutRepeats(notes));
    console.log(
      `${signs.length} sign(s), ${notes.length} note(s) in ${files.length} file(s) of ${skills} skill(s).${signs.length === 0 ? " No known sign is not a proof: read SKILL.md and the programs with powers." : ""}`,
    );
  }
  if (closed.length > 0) {
    console.error(`input error: ${closed.length} file(s) cannot be opened: ${closed.join(", ")}`);
    return 2;
  }
  return signs.length === 0 ? 0 : 1;
}

runScript(USAGE, main);
