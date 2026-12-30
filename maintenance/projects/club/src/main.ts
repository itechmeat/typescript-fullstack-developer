import { createApp } from "./app.ts";

createApp(process.env["DATA_DIR"] ?? "data").listen(Number(process.env["PORT"] ?? 3000));
