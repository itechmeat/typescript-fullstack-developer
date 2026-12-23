import { Hono } from "hono";

import { deleteInvoice, findInvoice, listInvoices } from "./invoice-store.ts";
import { requireUser } from "./session.ts";

export const invoiceRoutes = new Hono()
  .use(requireUser)
  .get("/", (c) => c.json(listInvoices(c.var.user.organizationId)))
  .get("/:id", (c) => {
    if (c.var.user.role !== "admin") return c.json({ error: "forbidden" }, 403);
    const invoice = findInvoice(c.req.param("id"));
    if (invoice === undefined) return c.json({ error: "not found" }, 404);
    return c.json(invoice);
  })
  .get("/:id/export", (c) => {
    if (c.var.user.role !== "admin") return c.json({ error: "forbidden" }, 403);
    const invoice = findInvoice(c.req.param("id"));
    if (invoice === undefined) return c.json({ error: "not found" }, 404);
    return c.text(`${invoice.number};${invoice.cents}`);
  })
  .delete("/:id", (c) => {
    if (c.var.user.role !== "admin") return c.json({ error: "forbidden" }, 403);
    return deleteInvoice(c.req.param("id"))
      ? c.body(null, 204)
      : c.json({ error: "not found" }, 404);
  });
