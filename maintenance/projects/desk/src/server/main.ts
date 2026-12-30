import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { openDatabase } from "./db/client.ts";
import { startDigests } from "./digest/run.ts";

const db = openDatabase(config.databasePath);
const app = createApp(db);
const stopDigests = startDigests(db);
const server = Bun.serve({ port: config.port, fetch: app.fetch });
console.log(`listening on ${server.url}`);

process.on("SIGTERM", async () => {
  stopDigests();
  await server.stop();
  process.exit(0);
});
