/**
 * Template: a GET request to an address that came from outside (a link
 * preview, an avatar, an import by URL). Place it at `src/safe-fetch.ts`.
 *
 * A server stands inside the network. An address chosen by a stranger can
 * name the server itself, a database next to it or the metadata service of
 * the cloud, which hands out credentials. This function
 *
 *   1. accepts only `https:` on the usual port, without credentials in it;
 *   2. resolves the name once and refuses it when any address is not public;
 *   3. connects to an address it has checked, so that a second answer of the
 *      name server cannot lead elsewhere, and takes the next one when it
 *      cannot be reached in its share of the time. That is safe for a GET; a
 *      request that changes something can have arrived before the failure;
 *   4. does the same for every redirect, the list of allowed hosts included;
 *   5. stops after a time, the lookup of the name included, and after a number of bytes.
 *
 * Give the caller one answer for every refusal. "No route", "refused" and
 * "timed out" as different answers are a map of your network.
 *
 * Runs on Bun: `tls.serverName` with an address in the URL is Bun's `fetch`.
 */

import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export class RefusedAddress extends Error {
  override readonly name = "RefusedAddress";
}

/** Everything the IANA registry does not list as globally reachable. */
const PRIVATE_V4 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  PRIVATE_V4.addSubnet(net, prefix, "ipv4");
}

/** Public IPv6 is one block; the parts of it that carry IPv4 or are examples are not. */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
const SPECIAL_V6 = new BlockList();
SPECIAL_V6.addSubnet("2001::", 23, "ipv6");
SPECIAL_V6.addSubnet("2001:db8::", 32, "ipv6");
SPECIAL_V6.addSubnet("2002::", 16, "ipv6");
SPECIAL_V6.addSubnet("3fff::", 20, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !PRIVATE_V4.check(address, "ipv4");
  if (family === 6) return GLOBAL_V6.check(address, "ipv6") && !SPECIAL_V6.check(address, "ipv6");
  return false;
}

/** What touches the network. A test passes its own. */
export interface Network {
  readonly resolve: (host: string) => Promise<readonly string[]>;
  readonly connect: (url: URL, address: string, signal: AbortSignal) => Promise<Response>;
}

export const network: Network = {
  resolve: async (host) => (await lookup(host, { all: true })).map(({ address }) => address),
  connect: (url, address, signal) => {
    const pinned = new URL(url);
    pinned.hostname = isIP(address) === 6 ? `[${address}]` : address;
    const isName = isIP(url.hostname.replace(/^\[|\]$/g, "")) === 0;
    return fetch(pinned, {
      headers: { host: url.host },
      // The certificate is checked against the name, not against the address.
      ...(isName ? { tls: { serverName: url.hostname } } : {}),
      redirect: "manual",
      keepalive: false,
      signal,
    });
  },
};

/** SUBJECT: the limits of your case. */
export interface Limits {
  readonly bytes: number;
  readonly milliseconds: number;
  readonly redirects: number;
  /** Known partners: only these hosts are asked, also after a redirect. Without the list every public host is. */
  readonly hosts?: readonly string[];
}
const LIMITS: Limits = { bytes: 1_000_000, milliseconds: 5000, redirects: 3 };

function parse(text: string, base?: URL): URL {
  const url = URL.parse(text, base?.href);
  if (url === null) throw new RefusedAddress("not an address");
  if (url.protocol !== "https:") throw new RefusedAddress("only https");
  if (url.port !== "") throw new RefusedAddress("only the usual port");
  if (url.username !== "" || url.password !== "") throw new RefusedAddress("credentials");
  return url;
}

/** The resolver of the system takes no signal: a name server that stays silent holds it for many seconds. */
async function inTime<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => {
    reject(signal.reason);
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function checkedAddresses(
  url: URL,
  resolve: Network["resolve"],
  signal: AbortSignal,
): Promise<readonly string[]> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) === 0 ? await inTime(resolve(host), signal) : [host];
  // One private address among public ones is enough to refuse the name. On a network with DNS64
  // that refuses every name with only IPv4 (64:ff9b::/96): use a resolver without DNS64 there.
  if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
    throw new RefusedAddress("not a public address");
  }
  return addresses;
}

/**
 * The next address when one cannot be reached: a server without IPv6 gets IPv6 addresses too.
 * One that stays silent has only its share of the time left until `end`, so the next is still asked.
 */
async function connectToOne(
  url: URL,
  addresses: readonly string[],
  connect: Network["connect"],
  signal: AbortSignal,
  end: number,
): Promise<Response> {
  let failure: unknown;
  for (const [index, address] of addresses.entries()) {
    const share = new AbortController();
    const wait = (end - performance.now()) / (addresses.length - index);
    // Cleared when the headers are there: the body has the rest of the time.
    const timer = setTimeout(() => {
      share.abort(new DOMException("the address did not answer", "TimeoutError"));
    }, wait);
    try {
      return await connect(url, address, AbortSignal.any([signal, share.signal]));
    } catch (error) {
      failure = error;
      if (signal.aborted) break;
    } finally {
      clearTimeout(timer);
    }
  }
  throw failure;
}

async function readUpTo(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const body: ReadableStream<Uint8Array> | null = response.body;
  if (body !== null) {
    for await (const chunk of body) {
      size += chunk.byteLength;
      // Leaving the loop cancels the rest of the body.
      // Written so that a limit that is no number refuses.
      if (!(size <= limit)) throw new RefusedAddress("the answer is too large");
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks);
}

export interface Answer {
  readonly url: string;
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array;
}

/** A GET request to an address from outside. Throws `RefusedAddress` for one that must not be asked. */
export async function safeFetch(
  text: string,
  limits: Limits = LIMITS,
  { resolve, connect }: Network = network,
): Promise<Answer> {
  const signal = AbortSignal.timeout(limits.milliseconds);
  const end = performance.now() + limits.milliseconds;
  let url = parse(text);
  for (let hop = 0; hop <= limits.redirects; hop += 1) {
    if (limits.hosts?.includes(url.hostname) === false) throw new RefusedAddress("not a partner");
    const addresses = await checkedAddresses(url, resolve, signal);
    const response = await connectToOne(url, addresses, connect, signal, end);
    const target = response.headers.get("location");
    if (response.status < 300 || response.status > 399 || target === null) {
      return {
        url: url.href,
        status: response.status,
        headers: response.headers,
        body: await readUpTo(response, limits.bytes),
      };
    }
    await response.body?.cancel();
    url = parse(target, url);
  }
  throw new RefusedAddress("too many redirects");
}
