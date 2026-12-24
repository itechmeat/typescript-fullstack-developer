/**
 * Template: the OpenAPI document says what the routes do.
 *
 * The document is generated, so the test checks the parts a client relies
 * on: every route is in it, the request schema is there, and the 400
 * response is the error shape the API really sends.
 *
 * How to adapt: replace the SUBJECT route with an import of the real app
 * and list its operations in the expectations.
 *
 * Reading: references/hono/openapi.md
 */
import { describe, expect, test } from "bun:test";

import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as z from "zod";

import { onError, validate } from "./errors.ts";
import {
  ErrorBodySchema,
  documentationRoutes,
  errorResponse,
  validateDocumented,
} from "./openapi.ts";

// SUBJECT: the documented routes -------------------------------------------------

const Note = z.object({ id: z.string(), text: z.string() }).meta({ ref: "Note" });
const NewNote = z.strictObject({ text: z.string().min(1).max(2000) });

function buildApp() {
  const api = new Hono().post(
    "/notes",
    describeRoute({
      summary: "Create a note",
      tags: ["notes"],
      responses: {
        201: {
          description: "Created",
          content: { "application/json": { schema: resolver(Note) } },
        },
        401: errorResponse("No valid token"),
      },
    }),
    validateDocumented("json", NewNote),
    (c) => c.json({ id: "n1", text: c.req.valid("json").text }, 201),
  );
  const base = new Hono();
  const app = base.route("/api", api);
  // The document is built from the routes of `base` when it is requested.
  app.route("/", documentationRoutes(base));
  app.onError(onError);
  return app;
}

// ---------------------------------------------------------------------------------

/** The parts of the document the test reads; the document is outside data for the test too. */
const Spec = z.object({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
  components: z.object({ schemas: z.record(z.string(), z.unknown()) }),
});
const Operation = z.object({
  responses: z.record(z.string(), z.unknown()),
  requestBody: z.unknown().optional(),
});

describe("OpenAPI document", () => {
  test("lists the route with its request schema and responses", async () => {
    const res = await buildApp().request("/openapi.json");
    expect(res.status).toBe(200);
    const spec = Spec.parse(await res.json());
    const operation = Operation.parse(spec.paths["/api/notes"]?.["post"]);
    expect(Object.keys(operation.responses).toSorted()).toEqual(["201", "400", "401"]);
    expect(JSON.stringify(operation.responses["400"])).toContain("#/components/schemas/Error");
    expect(JSON.stringify(operation.requestBody)).toContain('"maxLength":2000');
    const components = Object.keys(spec.components.schemas);
    expect(components).toContain("Note");
    expect(components).toContain("Error");
  });

  test("the documented 400 is the shape the route sends", async () => {
    const invalid = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "" }),
    };
    const res = await buildApp().request("/api/notes", invalid);
    expect(res.status).toBe(400);
    // The same body as `validate()` gives, so an API can move from one to the other.
    const plain = new Hono().post("/api/notes", validate("json", NewNote), (c) => c.body(null));
    plain.onError(onError);
    const same = await plain.request("/api/notes", invalid);
    const body: unknown = await res.json();
    expect(body).toEqual(await same.json());
    const { error } = ErrorBodySchema.parse(body);
    expect(error.code).toBe("invalid_input");
    expect(error.details).toMatchObject([{ path: "/text", code: "too_small" }]);
  });

  test("the reference page is served", async () => {
    const res = await buildApp().request("/docs");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toStartWith("text/html");
  });
});
