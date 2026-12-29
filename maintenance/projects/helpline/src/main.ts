import { createApp } from "./app.ts";

const app = createApp(process.env["DATA_DIR"] ?? "data");
await app.listen({ port: Number(process.env["PORT"] ?? 3000), host: "0.0.0.0" });

process.once("SIGTERM", () => void app.close());
