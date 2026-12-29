import { Hono } from "hono";

import type { Env } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { ApiError } from "../errors.ts";
import { page, type Place } from "./store.ts";

const write = ({ at, id }: Place) => `${at.getTime()}_${id}`;

function read(cursor: string): Place {
  const [, time, id] = /^(\d{1,15})_(.+)$/.exec(cursor) ?? [];
  if (time === undefined || id === undefined)
    throw new ApiError(400, "invalid", "The cursor cannot be read");
  return { at: new Date(Number(time)), id };
}

export const activityRoutes = (db: Db) =>
  new Hono<Env>().get("/", (c) => {
    const cursor = c.req.query("cursor");
    const after = cursor === undefined ? undefined : read(cursor);
    const { items, last } = page(db, c.get("viewer").orgId, after);
    return c.json({ items, next: last === undefined ? null : write(last) });
  });
