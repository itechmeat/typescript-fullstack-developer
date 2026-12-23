/**
 * Template: the one function that turns an HTTP call into checked data.
 * Every `queryFn` and `mutationFn` goes through it.
 *
 * The rules it enforces:
 * 1. A non-2xx answer throws `HttpError`. `fetch` resolves on 404 and 500;
 *    a `queryFn` that returns that body hands the screen an error as if it
 *    were data, and the cache keeps it.
 * 2. The body is parsed with a Zod schema before it gets a type. A body of
 *    another shape throws here, at the border, not three components later.
 * 3. The `signal` of the query is passed on, so `cancelQueries` and a
 *    `useQuery` that is no longer needed cancel the request. A request of
 *    `useSuspenseQuery` that is no longer needed runs to its end.
 *
 * SUBJECT: headers every request needs (auth is usually a cookie and needs
 * nothing here). The error shape of the API is the topic `hono`.
 * Reading: references/react/data-fetching.md
 * Checked against Zod 4.6.7.
 */

import type { z } from "zod";

export class HttpError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown, url: string) {
    super(`HTTP ${status} from ${url}`);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
  }
}

export interface FetchJsonInit {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Not JSON: the page of a proxy or plain text. The schema or HttpError shows it as it came.
    return text;
  }
}

export async function fetchJson<Schema extends z.ZodType>(
  url: string,
  schema: Schema,
  init: FetchJsonInit = {},
): Promise<z.output<Schema>> {
  const headers = new Headers({ accept: "application/json" });
  const request: RequestInit = { method: init.method ?? "GET", headers };
  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
    request.body = JSON.stringify(init.body);
  }
  if (init.signal !== undefined) request.signal = init.signal;

  const response = await fetch(url, request);
  const body = await readBody(response);
  if (!response.ok) throw new HttpError(response.status, body, url);
  return schema.parse(body);
}
