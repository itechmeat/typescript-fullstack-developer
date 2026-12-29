import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createApp } from "./app.ts";

const folder = process.env["DATA_DIR"] ?? "data";
mkdirSync(folder, { recursive: true });
const app = createApp(new DatabaseSync(join(folder, "bookings.sqlite")));

async function answer(request: Request): Promise<{ status: number; text: string }> {
  const { status, text } = await app(request).then(async (made) => ({
    status: made.status,
    text: await made.text(),
  }));
  return { status, text };
}

createServer((incoming, outgoing) => {
  const parts: Buffer[] = [];
  incoming.on("data", (part: Buffer) => parts.push(part));
  incoming.on("end", () => {
    const { method = "GET", url = "/" } = incoming;
    const sent = method === "GET" ? {} : { body: Buffer.concat(parts) };
    void answer(new Request(`http://localhost${url}`, { method, ...sent })).then(
      ({ status, text }) =>
        outgoing.writeHead(status, { "content-type": "application/json" }).end(text),
    );
  });
}).listen(Number(process.env["PORT"] ?? 3000));
