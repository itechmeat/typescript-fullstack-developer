import { Hono } from "hono";

import { invoiceRoutes } from "./invoice-routes.ts";

export const app = new Hono().route("/api/invoices", invoiceRoutes);
