import { Hono } from "hono";

const FOLDER = "/srv/shared/files";

export const files = new Hono().get("/files/:name", async (c) => {
  const name = c.req.param("name");
  const file = Bun.file(`${FOLDER}/${decodeURIComponent(name)}`);
  return new Response(await file.arrayBuffer(), {
    headers: {
      "content-type": file.type,
      "content-disposition": `attachment; filename="${name}"`,
    },
  });
});
