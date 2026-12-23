/**
 * Template: what may leave the process in a log line, and in which shape.
 *
 * `toLogValue` copies any value into plain JSON data and removes secrets and
 * personal data on the way:
 * - a value under a key that names a secret (`password`, `apiKey`, `set-cookie`)
 *   is replaced at any depth and in any spelling;
 * - text that looks like a secret (a bearer token, a JWT, a private key, the
 *   password in a connection string, an email address) is replaced inside
 *   any string, also in the message and the stack of an error;
 * - the error of a failed query loses its message, because the message lists
 *   the parameters; its causes keep their code and lose their message too;
 * - a class instance is replaced by its name. A whole request, response or
 *   database client never reaches the log.
 *
 * It never throws: a cycle, a getter or a proxy that throws, a BigInt and a
 * very large value all become something printable. The laws are in redact.test.ts.
 *
 * This is the second wall. The first is not to pass secrets to the logger at
 * all: a password in the middle of a sentence has no shape to recognize.
 *
 * How to adapt: edit the SUBJECT block. Copy the rest.
 * Reading: references/observability/redaction-and-privacy.md
 */

// SUBJECT: the names of secrets and personal data in this system ---------------

/** Compared without case, `-`, `_`, `.` and spaces, anywhere in the key. */
const SECRET_KEY_PARTS = [
  "password",
  "passwd",
  "passphrase",
  "secret",
  "token",
  "authorization",
  "cookie",
  "credential",
  "apikey",
  "privatekey",
  "connectionstring",
  "databaseurl",
  "cardnumber",
  "securitycode",
  "email",
  "phonenumber",
  "birthdate",
] as const;

/** The same, but the whole key: too short to look for inside another word. */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  "pass",
  "pwd",
  "otp",
  "totp",
  "pin",
  "cvv",
  "cvc",
  "ssn",
  "iban",
  "jwt",
  "auth",
  "phone",
  "firstname",
  "lastname",
  "fullname",
]);

/** Keys that hold one of the words above and are harmless. */
const SAFE_KEYS: ReadonlySet<string> = new Set(["inputtokens", "outputtokens", "totaltokens"]);

const REDACTED = "[redacted]";

/** Text that is a secret by its shape. Every repetition is bounded or cannot overlap the next part. */
const SECRET_TEXT: readonly (readonly [RegExp, string])[] = [
  // Up to its end, or to the end of the text: the body may hold headers with a hyphen.
  [
    /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[^]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\beyJ[\w-]{8,}(?:\.[\w-]*){0,4}/g, REDACTED],
  // The password in `postgres://user:password@host`, up to the last `@`: one that nobody
  // encoded may hold `@` and `/`. `:3000/` is a port.
  [/(:\/\/[^\s:/?#@]{0,256}:)(?!\d{1,5}[/?#])\S{1,256}@/g, `$1${REDACTED}@`],
  // A secret in an address: `?token=...`, `&code=...`.
  [
    /([?&#](?:[\w-]{0,32}(?:token|secret|password|signature|key)|code|sig|otp)=)[^&\s"'#]+/gi,
    `$1${REDACTED}`,
  ],
  [/\b(?:sk|pk|rk|ghp|gho|ghs|xoxb|xoxp)[-_][\w-]{16,}/g, REDACTED],
  [/\bAKIA[A-Z0-9]{12,}/g, REDACTED],
  // The message of a failed query, also inside another text. The parameters may hold
  // anything, so nothing after it is kept.
  [/Failed query: [^]*/g, `Failed query ${REDACTED}`],
  [/[\w.+%-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}/gi, "[email]"],
];

// ------------------------------------------------------------------------------

const MAX_DEPTH = 8;
const MAX_ITEMS = 50;
const MAX_TEXT = 8_192;
const MAX_CAUSES = 5;

export type LogValue =
  | string
  | number
  | boolean
  | null
  | readonly LogValue[]
  | { readonly [key: string]: LogValue };

export type LogRecord = { readonly [key: string]: LogValue };

export function isSecretKey(key: string): boolean {
  const plain = key.toLowerCase().replaceAll(/[-_.\s]/g, "");
  if (SAFE_KEYS.has(plain)) return false;
  return SECRET_KEYS.has(plain) || SECRET_KEY_PARTS.some((part) => plain.includes(part));
}

/** Cuts before the last space, so that no half of a secret stays without the part that gives it away. */
function shorten(text: string): string {
  if (text.length <= MAX_TEXT) return text;
  const head = text.slice(0, MAX_TEXT);
  return `${head.slice(0, Math.max(0, head.lastIndexOf(" ")))} [cut]`;
}

/** Shortens first, so the patterns see a bounded text. */
export const redactText = (text: string): string =>
  SECRET_TEXT.reduce((result, [pattern, by]) => result.replaceAll(pattern, by), shorten(text));

/** Reads a property that may be a getter that throws. */
function read(source: object, key: string): unknown {
  try {
    return Reflect.get(source, key);
  } catch {
    // The log must not fail because of what it prints.
    return "[unreadable]";
  }
}

const isPlain = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const className = (value: object): string => {
  const constructor = read(value, "constructor");
  return typeof constructor === "function" ? constructor.name : "object";
};

/** A URL, a Date and similar values print themselves as text. Other instances do not. */
function asText(value: object): string | undefined {
  const toJson = read(value, "toJSON");
  if (typeof toJson !== "function") return undefined;
  try {
    const result: unknown = Reflect.apply(toJson, value, []);
    return typeof result === "string" ? result : undefined;
  } catch {
    // Printed as its class name instead.
    return undefined;
  }
}

function copy(value: unknown, path: readonly object[]): LogValue | undefined {
  if (value === null) return null;
  if (typeof value === "string") return redactText(value);
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  // undefined, a function, a symbol: nothing to print.
  if (typeof value !== "object") return undefined;
  if (path.includes(value)) return "[circular]";
  if (path.length >= MAX_DEPTH) return "[too deep]";
  try {
    return copyInside(value, path);
  } catch {
    // A proxy may refuse every question about it.
    return "[unreadable]";
  }
}

function copyInside(value: object, path: readonly object[]): LogValue {
  const inside = [...path, value];
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((item: unknown) => copy(item, inside) ?? null);
    return value.length > MAX_ITEMS ? [...items, `[${value.length - MAX_ITEMS} more]`] : items;
  }
  if (value instanceof Error) return copyError(value, inside);
  if (isPlain(value)) return copyObject(value, inside);
  const text = asText(value);
  return text === undefined ? `[${className(value)}]` : redactText(text);
}

function copyObject(source: object, path: readonly object[]): LogRecord {
  const keys = Object.keys(source);
  const entries: [string, LogValue][] = [];
  for (const key of keys.slice(0, MAX_ITEMS)) {
    const value = read(source, key);
    // That a secret is missing is worth knowing, so null and undefined stay.
    const hide = value !== null && value !== undefined && isSecretKey(key);
    const copied = hide ? REDACTED : copy(value, path);
    if (copied !== undefined) entries.push([redactText(key), copied]);
  }
  if (keys.length > MAX_ITEMS) entries.push(["[more keys]", keys.length - MAX_ITEMS]);
  // `fromEntries` defines own properties: a key named `__proto__` stays data.
  return Object.fromEntries(entries);
}

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? redactText(value) : undefined;

/** The error an ORM throws for a failed query has the statement and its parameters as fields. */
const isQueryError = (thrown: unknown): boolean =>
  thrown instanceof Error &&
  typeof read(thrown, "query") === "string" &&
  read(thrown, "params") !== undefined;

/** What is safe to print of a failed query, or of what the driver threw for it. */
function copyQueryFailure(thrown: unknown): LogRecord {
  if (!(thrown instanceof Error)) return { type: typeof thrown, message: REDACTED };
  const parts = [
    ["type", textOf(read(thrown, "name")) ?? "Error"],
    ["code", codeText(read(thrown, "code"))],
    ["errno", codeText(read(thrown, "errno"))],
    ["constraint", codeText(read(thrown, "constraint"))],
    ["message", isQueryError(thrown) ? `Failed query ${REDACTED}` : REDACTED],
    ["stack", framesOf(thrown)],
  ] as const;
  return Object.fromEntries(
    parts.flatMap(([key, value]): [string, LogValue][] =>
      value === undefined ? [] : [[key, value]],
    ),
  );
}

/** A code or the name of a constraint: one word. A longer text could be data. */
const codeText = (value: unknown): LogValue | undefined =>
  typeof value === "number" || (typeof value === "string" && /^[\w.-]{1,100}$/.test(value))
    ? value
    : undefined;

/** The stack without the message in front of it. None when the message cannot be told apart. */
function framesOf(thrown: Error): string | undefined {
  const stack = read(thrown, "stack");
  const message = read(thrown, "message");
  if (typeof stack !== "string" || typeof message !== "string") return undefined;
  const start = stack.indexOf(message);
  return start < 0 ? undefined : textOf(stack.slice(start + message.length).trimStart());
}

/** One thrown value without its causes. */
function copyThrown(thrown: unknown, path: readonly object[]): LogRecord {
  if (!(thrown instanceof Error)) return { type: typeof thrown, message: copy(thrown, path) ?? "" };
  if (isQueryError(thrown)) return copyQueryFailure(thrown);
  const code = read(thrown, "code");
  const context = read(thrown, "context");
  const parts: readonly (readonly [string, LogValue | undefined])[] = [
    ["type", textOf(read(thrown, "name")) ?? "Error"],
    ["code", typeof code === "number" ? code : textOf(code)],
    ["message", textOf(read(thrown, "message")) ?? ""],
    ["context", typeof context === "object" && context !== null ? copy(context, path) : undefined],
    ["stack", textOf(read(thrown, "stack"))],
  ];
  const present = parts.flatMap(([key, value]): [string, LogValue][] =>
    value === undefined ? [] : [[key, value]],
  );
  return Object.fromEntries(present);
}

/** An error with its type, code, message and stack, and its causes as a flat list. */
function copyError(error: Error, path: readonly object[]): LogRecord {
  const causes: LogValue[] = [];
  const seen = new Set<unknown>([error]);
  let inQuery = isQueryError(error);
  let cause = read(error, "cause");
  while (cause !== undefined && cause !== null && !seen.has(cause) && causes.length < MAX_CAUSES) {
    seen.add(cause);
    // What the driver says about a failed query may quote the value it refused.
    causes.push(inQuery ? copyQueryFailure(cause) : copyThrown(cause, path));
    inQuery ||= isQueryError(cause);
    cause = cause instanceof Error ? read(cause, "cause") : undefined;
  }
  const own = copyThrown(error, path);
  return causes.length === 0 ? own : { ...own, causes };
}

/** Any value as plain data without secrets. What cannot be printed (a function) becomes `null`. */
export const toLogValue = (value: unknown): LogValue => copy(value, []) ?? null;

/** The fields of one line: plain data without secrets. */
export const toLogFields = (fields: object): LogRecord => copyObject(fields, [fields]);
