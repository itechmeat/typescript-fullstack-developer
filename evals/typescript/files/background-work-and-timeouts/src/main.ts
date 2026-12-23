import { notifyAll, type Subscriber } from "./notify.ts";

const subscribers: Subscriber[] = JSON.parse(process.env["SUBSCRIBERS"] ?? "[]");

const server = Bun.serve({
  port: Number(process.env["PORT"] ?? 3000),
  routes: {
    "/publish": {
      POST: () => {
        notifyAll(subscribers, { type: "published" });
        return new Response(null, { status: 202 });
      },
    },
  },
});

process.on("SIGTERM", async () => {
  await server.stop();
});
