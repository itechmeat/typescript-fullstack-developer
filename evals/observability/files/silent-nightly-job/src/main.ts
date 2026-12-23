import { runExport, type ExportStore } from "./jobs/export.ts";

const store: ExportStore = {
  rows: async () => (await fetch("http://orders.internal/rows")).json() as Promise<string[]>,
  upload: async (name, body) => {
    await fetch(`http://files.internal/${name}`, { method: "PUT", body });
  },
};

const DAY = 24 * 60 * 60 * 1000;

setInterval(() => {
  runExport(store, new Date().toISOString().slice(0, 10)).catch(() => {});
}, DAY);

Bun.serve({ port: 3000, fetch: () => new Response("ok") });
