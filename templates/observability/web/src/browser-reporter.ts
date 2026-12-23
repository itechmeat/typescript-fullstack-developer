/**
 * Template: what goes wrong in the browser of a visitor, sent to the API of
 * the project: uncaught errors, promises nobody handled, errors that React
 * saw, and the three web vitals.
 *
 * - One defect is sent once per page load, and a load sends a limited number
 *   of items. A render loop must not become an attack on the own API.
 * - Items wait and go out together: after some seconds, or when the page is
 *   hidden. Hidden is the last event that arrives for sure; `unload` is not.
 * - `sendBeacon` survives the end of the page. The reporter never waits for
 *   an answer, never tries again and never throws.
 * - The query and the fragment of every address are removed here, before
 *   anything leaves the browser. They hold tokens.
 *
 * Wiring, in the entry before the app is rendered:
 *
 *   const reporter = createBrowserReporter({ release: env.VITE_RELEASE, page });
 *   listen(reporter, window);
 *   void reportVitals(reporter);
 *
 * and in the error callbacks of the React root: `reporter.error("react", error)`.
 *
 * SUBJECT: `page`, a function that returns the pattern of the current route.
 * Reading: references/observability/browser.md
 */
import type { ClientReport, ClientReportItem } from "./client-report.ts";

type ErrorSource = Extract<ClientReportItem, { kind: "error" }>["source"];
type Vital = Omit<Extract<ClientReportItem, { kind: "vital" }>, "kind" | "page">;

export interface BrowserReporter {
  readonly error: (source: ErrorSource, thrown: unknown) => void;
  readonly vital: (vital: Vital) => void;
  /** Sends what waits, now. */
  readonly flush: () => void;
}

export interface BrowserReporterOptions {
  /** The release of this bundle. The maps of the same release explain its stacks. */
  readonly release: string;
  /** The pattern of the current route, `/notes/$noteId`. Never `location.href`. */
  readonly page: () => string;
  readonly endpoint?: string;
  readonly send?: (body: string) => void;
  readonly delayMs?: number;
}

/** Equal to the limits of the contract. The test sends the largest report through its schema. */
const LIMITS = {
  items: 20,
  name: 100,
  message: 500,
  stack: 4_000,
  page: 200,
  vital: 600_000,
} as const;
/** A beacon above 64 KiB is refused without an error, and so is a body on the API. */
const MAX_BYTES = 60_000;
const MAX_ITEMS_PER_LOAD = 50;

/** Not from this site, or not a defect. Read in the message and in the frame that threw. */
const IGNORED = [
  /(?:chrome|moz|safari-web)-extension:/,
  // An error in a script of another origin: the browser hides everything about it.
  /^Script error\.?$/m,
  // The browser moved the rest of the work to the next frame. Nothing is lost.
  /ResizeObserver loop/,
];

/** Up to the next space. Only the position of a frame, `:10:5`, and what closes the address stay. */
const withoutQuery = (text: string): string =>
  text.replaceAll(/[?#]\S*?(?=(?::\d{1,9}:\d{1,9})?[)\]}"'.,;]{0,9}(?:\s|$))/g, "");

/** The first line of a stack that names a place: the function that threw. */
const topFrame = (stack = ""): string =>
  stack.split("\n").find((line) => /:\d+:\d+\)?$/.test(line)) ?? "";

const sizeOf = (items: readonly ClientReportItem[]): number =>
  new TextEncoder().encode(JSON.stringify(items)).length;

const isErrorLike = (value: unknown): value is Error =>
  // Not `instanceof Error`: an error from a frame has another `Error`.
  typeof value === "object" &&
  value !== null &&
  "message" in value &&
  typeof value.message === "string" &&
  "name" in value &&
  typeof value.name === "string";

function describe(thrown: unknown): { name: string; message: string; stack?: string } {
  if (!isErrorLike(thrown)) return { name: typeof thrown, message: String(thrown) };
  const { name, message, stack } = thrown;
  return typeof stack === "string" ? { name, message, stack } : { name, message };
}

const randomId = (): string =>
  // Not `randomUUID()`: it does not exist on a page without HTTPS.
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export function createBrowserReporter(options: BrowserReporterOptions): BrowserReporter {
  const { release, page, endpoint = "/api/client-reports", delayMs = 5_000 } = options;
  const send =
    options.send ??
    ((body: string) =>
      void navigator.sendBeacon(endpoint, new Blob([body], { type: "application/json" })));
  const load = randomId();
  const seen = new Set<string>();
  let waiting: ClientReportItem[] = [];
  let accepted = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (waiting.length === 0) return;
    const report: ClientReport = { release, load, items: waiting };
    waiting = [];
    try {
      send(JSON.stringify(report));
    } catch {
      // A report that cannot be sent is lost. An error here would report itself.
    }
  };

  const add = (item: ClientReportItem): void => {
    if (accepted >= MAX_ITEMS_PER_LOAD) return;
    accepted += 1;
    if (sizeOf([...waiting, item]) > MAX_BYTES) flush();
    waiting.push(item);
    // The final vitals arrive after the page was hidden. No timer runs then.
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (hidden || waiting.length >= LIMITS.items) flush();
    else timer ??= setTimeout(flush, delayMs);
  };

  const pageNow = (): string => {
    try {
      const pattern = withoutQuery(page()).slice(0, LIMITS.page);
      return pattern.startsWith("/") ? pattern : "/";
    } catch {
      // The router is not ready yet. The report is worth more than its page.
      return "/";
    }
  };

  return {
    error: (source, thrown) => {
      try {
        // Cancelled work, a request of a page that was left, is no defect.
        const { name, message, stack } = describe(thrown);
        if (name === "AbortError") return;
        if (IGNORED.some((pattern) => pattern.test(`${message}\n${topFrame(stack)}`))) return;
        const key = `${name}\n${message}\n${stack?.split("\n", 3).join("\n") ?? ""}`;
        if (seen.has(key) || accepted >= MAX_ITEMS_PER_LOAD) return;
        seen.add(key);
        add({
          kind: "error",
          source,
          name: name.slice(0, LIMITS.name),
          message: withoutQuery(message).slice(0, LIMITS.message),
          ...(stack === undefined ? {} : { stack: withoutQuery(stack).slice(0, LIMITS.stack) }),
          page: pageNow(),
        });
      } catch {
        // A thrown value may refuse to be read. The page goes on.
      }
    },
    vital: ({ name, value, rating }) =>
      add({
        kind: "vital",
        name,
        value: Math.min(value, LIMITS.vital),
        rating,
        page: pageNow(),
      }),
    flush,
  };
}

/** Connects the reporter to a window. Returns the function that disconnects it. */
export function listen(reporter: BrowserReporter, page: Window): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  page.addEventListener(
    "error",
    // `error` is null when a script of another origin failed.
    (event) => reporter.error("window", event.error ?? event.message),
    { signal },
  );
  page.addEventListener("unhandledrejection", (event) => reporter.error("promise", event.reason), {
    signal,
  });
  page.document.addEventListener(
    "visibilitychange",
    () => {
      if (page.document.visibilityState === "hidden") reporter.flush();
    },
    { signal },
  );
  return () => listening.abort();
}

/**
 * The web vitals. The library is loaded later as a chunk of its own; it reads
 * what the browser has already measured. Call it once per page load.
 */
export async function reportVitals(reporter: BrowserReporter): Promise<void> {
  try {
    const { onCLS, onINP, onLCP } = await import("web-vitals");
    for (const observe of [onCLS, onINP, onLCP]) {
      observe(({ name, value, rating }) => {
        if (name === "CLS" || name === "INP" || name === "LCP") {
          reporter.vital({ name, value: Math.round(value * 1000) / 1000, rating });
        }
      });
    }
  } catch {
    // The chunk did not load. The page works without it.
  }
}
