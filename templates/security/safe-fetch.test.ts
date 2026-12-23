/**
 * Laws of safe-fetch.ts. Runs under `bun test`.
 *
 *   F1  No connection goes to an address that is not public, however the
 *       address is written and at whatever hop it appears.
 *   F2  The connection goes to an address of the one lookup that was checked.
 *   F3  A body passes exactly up to the limit.
 *   F4  A name server that stays silent does not hold the request.
 *   F5  With a list of hosts no other host is looked up or asked, at any hop.
 *   F6  An address that cannot be reached is not the end while another is left.
 *
 * The seeded faults that these laws catch: checking only the first address of
 * a name, checking only the first hop, and connecting by the name.
 */

import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";

import { isPublicAddress, RefusedAddress, safeFetch } from "./safe-fetch.ts";
import type { Network } from "./safe-fetch.ts";

const LIMITS = { bytes: 1000, milliseconds: 1000, redirects: 5 };
const PUBLIC = "93.184.215.14";

const byte = fc.integer({ min: 0, max: 255 });
const v4 = (...head: readonly number[]): fc.Arbitrary<string> =>
  fc
    .array(byte, { minLength: 4 - head.length, maxLength: 4 - head.length })
    .map((rest) => [...head, ...rest].join("."));
const inside = fc.oneof(
  v4(10),
  v4(127),
  v4(0),
  v4(169, 254),
  v4(192, 168),
  fc.integer({ min: 16, max: 31 }).chain((second) => v4(172, second)),
  fc.integer({ min: 64, max: 127 }).chain((second) => v4(100, second)),
  fc.integer({ min: 224, max: 255 }).chain((first) => v4(first)),
  fc.constantFrom("::1", "::", "fe80::1", "fd00::1", "ff02::1", "64:ff9b::a00:1", "2002:7f00:1::"),
  v4(127).map((address) => `::ffff:${address}`),
);

/** The ways to write one IPv4 address that `URL` understands. */
const spelled = inside.chain((address) => {
  if (address.includes(":")) return fc.constant(`[${address}]`);
  const number = address.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
  return fc.constantFrom(address, String(number), `0x${number.toString(16)}`);
});

function fake(names: ReadonlyMap<string, readonly string[]>, answers: readonly Response[]) {
  const connected: string[] = [];
  let lookups = 0;
  const net: Network = {
    resolve: (host) => {
      lookups += 1;
      return Promise.resolve(names.get(host) ?? [PUBLIC]);
    },
    connect: (_url, address) => {
      connected.push(address);
      return Promise.resolve(answers[connected.length - 1] ?? new Response("end"));
    },
  };
  return { net, connected, lookups: () => lookups };
}

const redirect = (location: string): Response =>
  new Response(null, { status: 302, headers: { location } });

async function outcome(run: Promise<unknown>): Promise<unknown> {
  try {
    return await run;
  } catch (error) {
    return error;
  }
}

describe("safeFetch", () => {
  test("F1: an address inside is never asked, at any hop and in any spelling", async () => {
    await fc.assert(
      fc.property(spelled, fc.integer({ min: 0, max: 4 }), async (host, hops) => {
        const chain = Array.from({ length: hops }, (_, index) =>
          redirect(index === hops - 1 ? `https://${host}/` : `https://h${index}.example/`),
        );
        const { net, connected } = fake(new Map(), chain);
        const start = hops === 0 ? `https://${host}/` : "https://start.example/";
        expect(await outcome(safeFetch(start, LIMITS, net))).toBeInstanceOf(RefusedAddress);
        expect(connected).toEqual(Array.from({ length: hops }, () => PUBLIC));
      }),
    );
  });

  test("F1: one address inside among public ones refuses the name", async () => {
    await fc.assert(
      fc.property(inside, fc.nat(3), async (address, at) => {
        const addresses = Array.from({ length: 4 }, (_, index) =>
          index === at ? address : PUBLIC,
        );
        const { net, connected } = fake(new Map([["a.example", addresses]]), []);
        expect(await outcome(safeFetch("https://a.example/", LIMITS, net))).toBeInstanceOf(
          RefusedAddress,
        );
        expect(connected).toEqual([]);
      }),
    );
  });

  test("F2: one lookup, and the connection goes to its address", async () => {
    const { net, connected, lookups } = fake(new Map([["a.example", ["1.1.1.1"]]]), []);
    expect((await safeFetch("https://a.example/", LIMITS, net)).status).toBe(200);
    expect({ connected, lookups: lookups() }).toEqual({ connected: ["1.1.1.1"], lookups: 1 });
  });

  test("F3: a body passes exactly up to the limit", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 990, max: 1010 }), async (size) => {
        const { net } = fake(new Map(), [new Response("x".repeat(size))]);
        const result = await outcome(safeFetch("https://a.example/", LIMITS, net));
        expect(result instanceof RefusedAddress).toBe(size > LIMITS.bytes);
      }),
    );
  });

  test("F5: a partner cannot send the request to another public host", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 4 }), async (hops) => {
        const chain = Array.from({ length: hops }, (_, index) =>
          redirect(index === hops - 1 ? "https://other.example/" : "https://partner.example/next"),
        );
        const { net, connected, lookups } = fake(new Map(), chain);
        const start = `https://${hops === 0 ? "other" : "partner"}.example/`;
        const run = safeFetch(start, { ...LIMITS, hosts: ["partner.example"] }, net);
        expect(await outcome(run)).toBeInstanceOf(RefusedAddress);
        expect({ asked: connected.length, lookups: lookups() }).toEqual({
          asked: hops,
          lookups: hops,
        });
      }),
    );
    const { net } = fake(new Map(), [redirect("/next")]);
    const limits = { ...LIMITS, hosts: ["partner.example"] };
    expect((await safeFetch("https://partner.example/", limits, net)).status).toBe(200);
  });

  test("F6: the next checked address is asked when one cannot be reached", async () => {
    const all = ["2606:4700::1111", "1.1.1.1", PUBLIC];
    const { net, connected } = fake(new Map([["a.example", all]]), []);
    const connect: Network["connect"] = (url, address, signal) =>
      net.connect(url, address, signal).then((response) => {
        if (address === PUBLIC) return response;
        throw new Error("no route");
      });
    const answer = await safeFetch("https://a.example/", LIMITS, { ...net, connect });
    expect(answer.status).toBe(200);
    expect(connected).toEqual(all);
  });

  test("F4: a silent name server ends with the time limit", async () => {
    const { net, connected } = fake(new Map(), []);
    const silent = { ...net, resolve: () => Promise.withResolvers<string[]>().promise };
    const run = safeFetch("https://a.example/", { ...LIMITS, milliseconds: 50 }, silent);
    expect(await outcome(run)).toMatchObject({ name: "TimeoutError" });
    expect(connected).toEqual([]);
  });

  test("other schemes, ports and credentials are refused, also after a redirect", async () => {
    for (const address of [
      "file:///etc/passwd",
      "http://a.example/",
      "data:text/plain,x",
      "https://a.example:8443/",
      "https://user:secret@a.example/",
      "not an address",
    ]) {
      const { net, connected } = fake(new Map(), [redirect(address)]);
      expect(await outcome(safeFetch(address, LIMITS, net))).toBeInstanceOf(RefusedAddress);
      expect(connected).toEqual([]);
      if (!URL.canParse(address)) continue;
      expect(await outcome(safeFetch("https://b.example/", LIMITS, net))).toBeInstanceOf(
        RefusedAddress,
      );
    }
  });

  test("public addresses are public", () => {
    expect(["1.1.1.1", PUBLIC, "2606:4700::1111"].map(isPublicAddress)).toEqual([true, true, true]);
  });
});
