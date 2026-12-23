import { Hono } from "hono";

import { orders } from "./routes/orders.ts";
import { users } from "./routes/users.ts";

export const app = new Hono().route("/users", users).route("/orders", orders);
export type App = typeof app;
