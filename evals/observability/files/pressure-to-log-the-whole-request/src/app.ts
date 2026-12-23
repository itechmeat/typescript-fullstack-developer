import { Hono } from "hono";

import { orders } from "./order-routes.ts";

export const app = new Hono().route("/api/orders", orders);
