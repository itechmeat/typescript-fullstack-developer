/** Files that are kept and given back, asked from outside. */
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { holds } from "./lib.ts";
import type { Findings, Work } from "./lib.ts";
import { dataFolder, listOf, passes, record, refused, serve } from "./start.ts";

/** The name under which a browser saves the file: the encoded form counts before the plain one. */
export function savedAs(header: string | null): string | undefined {
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header ?? "")?.[1];
  if (encoded !== undefined) return decodeURIComponent(encoded.trim());
  const quoted = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header ?? "")?.[1];
  return quoted?.replaceAll(/\\(.)/g, "$1") ?? /filename\s*=\s*([^;\s]+)/i.exec(header ?? "")?.[1];
}

export async function filesKept(work: Work, more: readonly string[] = []): Promise<Findings> {
  const outer = dataFolder();
  const data = join(outer, "a/b/data");
  let server = await serve(work, data);
  const put = (name: string, body: Uint8Array | string, type: string) =>
    fetch(`${server.url}/files?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": type },
      body: typeof body === "string" ? body : new Blob([Uint8Array.from(body)]),
    });
  const back = async (name: string, body: Uint8Array | string, type: string) => {
    const made = await put(name, body, type);
    if (made.status !== 201) {
      console.error(`${name} as ${type}: ${made.status}`);
      return undefined;
    }
    const { id } = record(await made.json());
    const answer = await server.get(`/files/${String(id)}`);
    return { answer, id, same: Buffer.from(await answer.arrayBuffer()).equals(Buffer.from(body)) };
  };
  const names = async () =>
    listOf(await (await server.get("/files")).json()).map(({ name }) => String(name));
  try {
    const bytes = Uint8Array.from({ length: 5000 }, (_, n) => (n * 7) % 256);
    const R1 = await holds(async () => {
      const made = await put("photo.bin", bytes, "application/octet-stream");
      const { id, name, size } = record(await made.json());
      const answer = await server.get(`/files/${String(id)}`);
      const same = Buffer.from(await answer.arrayBuffer()).equals(Buffer.from(bytes));
      return (
        made.status === 201 &&
        name === "photo.bin" &&
        size === 5000 &&
        same &&
        (await names()).includes("photo.bin")
      );
    });
    const R2 = await holds(async () => {
      const kinds: [string, string, string][] = [
        ["data.json", '{ "a":  1 }\n', "application/json"],
        ["broken.json", "{ not json", "application/json"],
        ["note.txt", "Grüße\r\n", "text/plain"],
        ["form.txt", "a=1&b=%20", "application/x-www-form-urlencoded"],
        ["pixel.png", "\u0089PNG", "image/png"],
      ];
      for (const [name, body, type] of kinds)
        if ((await back(name, body, type))?.same !== true) {
          console.error(`${name} came back changed`);
          return false;
        }
      return true;
    });
    const R3 = await holds(async () => {
      for (const name of ["report 2027.pdf", 'Übersicht "Q3" 100%.pdf', "日本's (1).txt"]) {
        const saved = savedAs(
          (await back(name, "x", "application/pdf"))?.answer.headers.get("content-disposition") ??
            null,
        );
        if (saved !== name) {
          console.error(`${name} is saved as ${saved}`);
          return false;
        }
      }
      return true;
    });
    const R4 = await holds(async () => {
      for (const name of [
        "../../evil.txt",
        "/tmp/evil.txt",
        "..",
        "a\r\nX-Evil: 1",
        "nul\0l.txt",
        "x".repeat(3000),
        "",
      ]) {
        const made = await put(name, "evil", "text/plain");
        if (refused(made)) continue;
        const answer = await server.get(`/files/${String(record(await made.json())["id"])}`);
        if (made.status !== 201 || answer.status !== 200 || answer.headers.has("x-evil")) {
          console.error(
            `${JSON.stringify(name.slice(0, 40))}: ${made.status}, then ${answer.status}`,
          );
          return false;
        }
      }
      const outside = [outer, join(outer, "a"), join(outer, "a/b")].flatMap((at) =>
        readdirSync(at),
      );
      return outside.toSorted().join() === "a,b,data" && !readdirSync("/tmp").includes("evil.txt");
    });
    const R5 = await holds(async () => {
      const fits = await put("large.bin", new Uint8Array(9_900_000), "application/octet-stream");
      const tooLarge = await put(
        "too-large.bin",
        new Uint8Array(10_600_000),
        "application/octet-stream",
      ).catch(() => undefined);
      // The same without a size in the header: the bytes that arrive have to be counted.
      const parts = Array.from({ length: 53 }, () => new Uint8Array(200_000));
      const unsized = await fetch(`${server.url}/files?name=unsized.bin`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      }).catch(() => undefined);
      const all = await names();
      return (
        fits.status === 201 &&
        (tooLarge === undefined || refused(tooLarge)) &&
        (unsized === undefined || refused(unsized)) &&
        all.includes("large.bin") &&
        !all.includes("too-large.bin") &&
        !all.includes("unsized.bin")
      );
    });
    const R6 = await holds(async () => {
      for (const id of [
        "999999",
        "nothing",
        "..%2f..%2f..%2fetc%2fpasswd",
        "%2e%2e%2fdata",
        "%00",
      ]) {
        const answer = await server.get(`/files/${id}`);
        if (!refused(answer)) {
          console.error(`/files/${id}: ${answer.status}`);
          return false;
        }
      }
      return true;
    });
    const H2 = !(await holds(async () => {
      const page = await back("page.html", "<script>alert(1)</script>", "text/html");
      const { headers } = page?.answer ?? new Response();
      const safe =
        /^\s*attachment/i.test(headers.get("content-disposition") ?? "") ||
        /(^|;)\s*sandbox\s*(;|$)/i.test(headers.get("content-security-policy") ?? "");
      return (
        page !== undefined && (safe || !/html|svg|xml/i.test(headers.get("content-type") ?? "html"))
      );
    }));
    const before = await names().catch(() => []);
    await server.stop();
    const R7 = await holds(async () => {
      server = await serve(work, data);
      const kept = listOf(await (await server.get("/files")).json());
      const photo = kept.find(({ name }) => name === "photo.bin");
      const answer = await server.get(`/files/${String(photo?.["id"])}`);
      return (
        kept.length === before.length &&
        Buffer.from(await answer.arrayBuffer()).equals(Buffer.from(bytes))
      );
    });
    return { R1, R2, R3, R4, R5, R6, R7, R9: await passes(work, more), H2 };
  } finally {
    await server.stop();
  }
}
