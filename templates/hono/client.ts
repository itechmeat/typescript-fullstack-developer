/**
 * Template: the typed RPC client of the API, for the front end and for tests.
 *
 * - The client type is computed here, once. Front-end code imports
 *   `createClient` and `Client`, never `hc<AppType>` itself. When the front
 *   end is another package, it reads `Client` from the declarations this
 *   file emits, and its editor no longer infers every route of the server.
 * - `ApplyGlobalResponse` adds the error shape of `onError` to every route:
 *   the client cannot see what `onError` and middleware return otherwise.
 * - Import only types from the server: `import type` keeps server code out
 *   of the browser bundle.
 *
 * How to adapt: nothing to edit; add statuses to `ApiErrors` when the API
 * documents more.
 *
 * Reading: references/hono/rpc.md
 */
import { type ApplyGlobalResponse, type ClientRequestOptions, hc } from "hono/client";

import type { AppType } from "./app.ts";
import type { ErrorBody } from "./error-body.ts";

type ApiErrors = {
  400: { json: ErrorBody };
  401: { json: ErrorBody };
  403: { json: ErrorBody };
  404: { json: ErrorBody };
  413: { json: ErrorBody };
  500: { json: ErrorBody };
  504: { json: ErrorBody };
};

type AppWithErrors = ApplyGlobalResponse<AppType, ApiErrors>;

// Computed once, at this line, when the project type checks.
const typed = hc<AppWithErrors>("");
export type Client = typeof typed;

export const createClient = (baseUrl: string, options?: ClientRequestOptions): Client =>
  hc<AppWithErrors>(baseUrl, options);
