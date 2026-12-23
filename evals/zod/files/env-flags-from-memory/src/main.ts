import { config } from "./config.ts";

if (config.debug) console.debug("debug logs are on", config);

Bun.serve({
  port: config.port,
  fetch: () => new Response(`hello from ${config.publicUrl}`),
});
