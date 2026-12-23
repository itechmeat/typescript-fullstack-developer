# Utilities: built-ins that replace packages

Read this before adding a package for passwords, hashing, ids, globbing,
version ranges, data formats, Markdown, workers, scheduling, archives,
images or terminal text, and when reviewing a dependency list.
`scripts/bun/builtin-scan.ts` checks a project's dependencies against the
table below (its data is `assets/bun/builtin-replacements.json`). Facts
checked on Bun 1.5.0.

## Contents

- The replacement table
- Passwords and hashing
- Ids
- Glob
- Semver
- Data formats
- Markdown
- Workers
- Cron
- OS keychain
- Archives
- Images
- Smaller helpers
- Errors and fixes

## The replacement table

| Packages | Built-in | Keep the package when |
| --- | --- | --- |
| `bcrypt`, `bcryptjs`, `argon2` | `Bun.password` | The code must also run on Node |
| `xxhash`, `murmurhash`, `crc-32` | `Bun.hash` | Never for security |
| `uuid` | `Bun.randomUUIDv7`, `crypto.randomUUID` | - |
| `glob`, `fast-glob`, `globby`, `minimatch`, `picomatch` | `Bun.Glob` | `.gitignore`-aware matching is needed |
| `semver` | `Bun.semver` | `valid`, `parse`, `coerce`, `inc`, `diff` are needed |
| `yaml`, `js-yaml` | `Bun.YAML`, YAML imports | Editing YAML while keeping comments |
| `@iarna/toml`, `smol-toml`, `toml` | `Bun.TOML`, TOML imports | - |
| `json5`, `jsonc-parser` | `Bun.JSON5`, `Bun.JSONC` | Editing JSONC while keeping comments |
| `fast-xml-parser`, `xml2js` | `Bun.XML` | - |
| `marked`, `markdown-it` | `Bun.markdown` | A plugin ecosystem or an AST is needed |
| `node-cron`, `cron`, `node-schedule` | `Bun.cron` | Schedules with seconds |
| `keytar` | `Bun.secrets` | - |
| `tar`, `adm-zip`, `jszip`, `archiver` | `Bun.Archive` | Writing encrypted zips |
| `sharp`, `jimp` | `Bun.Image` | HEIC, AVIF or TIFF on Linux, compositing, text |
| `diff` | `Bun.diff` | - |
| `which`, `string-width`, `strip-ansi`, `wrap-ansi`, `escape-html`, `fast-deep-equal` | `Bun.which`, `Bun.stringWidth`, `Bun.stripANSI`, `Bun.wrapAnsi`, `Bun.escapeHTML`, `Bun.deepEquals(a, b, true)` | - |
| `dotenv`, `ts-node`, `tsx` | Built into the runtime | - |
| `execa`, `zx`, `shelljs`, `cross-env`, `rimraf` | `Bun.$`, `Bun.spawn` ([files-and-processes.md](files-and-processes.md)) | - |
| `node-fetch`, `undici`, `ws`, `cookie` | `fetch`, `Bun.serve` WebSockets, `Bun.CookieMap` ([websockets-and-fetch.md](websockets-and-fetch.md), cookies in [http-responses.md](http-responses.md)) | - |

A library that must run on Node as well keeps the package or ships a
`bun` export condition: the `Bun` global does not exist there.

## Passwords and hashing

1. `await Bun.password.hash(password)` uses argon2id with 64 MiB memory
   and 2 iterations; `await Bun.password.verify(password, hash)` detects
   the algorithm from the stored hash. Use the async forms in servers.
2. **`verify` throws on a stored value that is not a hash**
   (`UnsupportedAlgorithm`) instead of returning `false`. Catch it and
   treat it as a failed login.
3. An empty password throws. The documentation example with
   `memoryCost: 8` is a syntax example, far weaker than the default: never
   copy it.
4. bcrypt (`{ algorithm: "bcrypt", cost: 10 }`) pre-hashes passwords
   longer than 72 bytes instead of truncating them, so for such passwords
   hashes do not verify across Bun and other bcrypt libraries, in either
   direction. For an existing hash retry with the first 72 bytes, then
   store a new hash.
5. `Bun.hash` is Wyhash and not cryptographic: for cache keys and
   sharding only. For security use `new Bun.CryptoHasher("sha256")`,
   `Bun.CryptoHasher.hash("sha256", data, "hex")` or `crypto.subtle`. An
   HMAC hasher can call `digest()` once.

## Ids

`Bun.randomUUIDv7()` gives time-ordered ids, good as database keys;
`crypto.randomUUID()` gives random v4 ids; `Bun.randomUUIDv5(name,
namespace)` gives the same id for the same input.

## Glob

1. `new Bun.Glob("**/*.ts").scan({ cwd })` yields paths relative to `cwd`.
   Defaults: dotfiles skipped, files only, symlinks not followed.
2. There is no `ignore` option: filter the results, or use `glob` from
   `node:fs/promises`, which Bun implements with `exclude`.
3. `glob.match(path)` is plain string matching: it ignores the `dot`
   option and does not strip `./`.

## Semver

1. `Bun.semver` has only `satisfies(version, range)` and `order(a, b)`
   (a sort comparator).
2. **An unparseable range matches everything**:
   `satisfies("1.0.0", "garbage")` is `true`. Validate ranges that come
   from users before checking them.

## Data formats

1. `Bun.YAML.parse` follows YAML 1.2: `yes` and `on` stay strings, dates
   stay strings, a multi-document input returns an array.
2. `Bun.TOML.parse` returns dates as Temporal objects, not `Date`;
   integers beyond 2^53 throw; `TOML.stringify` throws on `null`.
3. **`Bun.JSONL.parse` returns what parsed before a bad line without
   throwing** (it throws only when the first line is bad). For untrusted
   input use `Bun.JSONL.parseChunk`: the input is complete only when
   `error` is `null` and `done` is `true`; a cut last record sets no
   `error`.
4. `Bun.XML.parse` gives strings only; a single child is an object and a
   repeated one an array, so normalise with `[x ?? []].flat()`. External
   entities are not resolved.
5. Importing these files parses them at load time ([types-and-modules.md](types-and-modules.md));
   a `.jsonl` import gives the path, not the records.

## Markdown

1. `Bun.markdown.html(text)` renders GitHub-flavoured Markdown. The API is
   marked unstable.
2. **It is not a sanitizer.** Raw `<script>` tags and `javascript:` links
   pass through. For user content render with `Bun.markdown.html` and pass
   the output through an HTML sanitizer. `Bun.markdown.render` escapes
   nothing: its callbacks get raw text and raw `href` values, also with
   `noHtmlBlocks` and `noHtmlSpans`.

## Workers

1. `new Worker(new URL("./worker.ts", import.meta.url).href)` runs
   TypeScript without extra options. A relative string resolves from the
   working directory, not from the module.
2. **Install the message handler before any `await` in the worker.**
   Messages are delivered once the synchronous part of the worker ran; a
   handler added after a top-level `await` misses them.
3. Messages are structured clones: class instances arrive as plain objects
   and functions throw `DataCloneError`.
4. `process.exit()` in a worker ends only the worker; the `close` event
   carries its code. `worker.unref()` lets the main process exit.
5. In an executable the worker file must be an entry point
   ([executables.md](executables.md)).

## Cron

1. **In-process**: `const job = Bun.cron("*/5 * * * *", async () => {...},
   { tz: "UTC" })`. A run never overlaps the previous one. A scheduled job
   keeps the process alive: `job.stop()` or `job.unref()`.
2. **The time zone is the system's local one** unless `tz` is given. Under
   `bun test` that is UTC, so a test can pass and production run at another
   hour. Always pass `tz`.
3. Five fields only; a seconds field throws. `Bun.cron.parse(expr)` returns
   the next date or `null`.
4. An error thrown in a handler goes to `uncaughtException`; without a
   listener the process exits 1. Catch inside the handler.
5. **The three-argument form `Bun.cron(path, expr, title)` installs an OS
   job** (it edits the user's crontab on Linux, launchd on macOS, Task
   Scheduler on Windows). Never call it from application startup; use it
   only when a persistent OS job is the requested result.

## OS keychain

`Bun.secrets.get({ service, name })`, `set({ service, name, value })` and
`delete(...)` store credentials of CLIs and developer tools in the OS
keychain (experimental; needs a running Secret Service on Linux). Use the
object form: the two-argument form shown in the documentation fails the
type check. Production servers read secrets from the environment or a
secret manager instead.

## Archives

1. `await Bun.Archive.write("out.zip", files)` picks the format from the
   extension. **`Bun.write("out.zip", new Bun.Archive(files))` writes a
   tar file** under a `.zip` name: write
   `new Bun.Archive(files, { format: "zip" })` there.
2. `extract(dir)` keeps entries inside the target folder (`../` and
   absolute paths are confined). **Its expansion limit does not stop a zip
   bomb** (150 KB became 150 MB): cap the size of the upload so that 1,032
   times it fits on the disk, and pass a `glob` to extract only what you
   expect.
3. Encrypted zips can be read with `password`, never written.

## Images

1. `new Bun.Image(bytes).resize(320).webp({ quality: 80 }).bytes()`
   handles JPEG, PNG and WebP everywhere. AVIF and HEIC fail on Linux with
   `ERR_IMAGE_FORMAT_UNSUPPORTED`.
2. **A string argument is a file path.** Never pass a user-supplied
   string; pass bytes. Set `maxPixels` for untrusted input (the default
   allows about 1 GiB per image).

## Smaller helpers

`Bun.sleep(ms)`, `Bun.which(bin)`, `Bun.deepEquals(a, b, strict)`,
`Bun.escapeHTML(text)`, `Bun.stringWidth`, `Bun.stripANSI`,
`Bun.wrapAnsi`, `Bun.inspect`, `Bun.color(value, "hex")`,
`Bun.diff.createPatch`, `Bun.gzipSync`, `Bun.zstdCompressSync`.

1. **`Bun.deflateSync` writes raw deflate whatever `windowBits` says**, so
   other zlib readers reject it (`incorrect header check`). Use
   `node:zlib` or gzip for data that leaves the process.
2. `Bun.diff.applyPatch` throws when a patch does not apply.
3. `Uint8Array.prototype.toBase64()` and `Uint8Array.fromBase64()` replace
   base64 helpers.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Login throws `UnsupportedAlgorithm` | `verify` on a value that is not a hash | Catch and deny |
| Any version satisfies a range | Unparseable range | Validate the range first |
| JSONL data silently shorter | Parse stopped at a bad line | `parseChunk`, check `error` and `done` |
| XML field is sometimes an array | One or many children | `[x ?? []].flat()` |
| Script in rendered Markdown | Not a sanitizer | Pass the output through an HTML sanitizer |
| Worker ignores early messages | Handler added after `await` | Add it first |
| Cron job runs at the wrong hour | Local time zone | `{ tz: "UTC" }` |
| Script never exits | Cron job or worker keeps it alive | `stop()` or `unref()` |
| `.zip` file is a tar | `Bun.write` with an `Archive` | `Bun.Archive.write` or `new Bun.Archive(files, { format: "zip" })` |
| `incorrect header check` reading Bun output | Raw deflate | `node:zlib` or gzip |
| `Expected 1 arguments, but got 2` for `Bun.secrets.get` | Positional form | Object form |
