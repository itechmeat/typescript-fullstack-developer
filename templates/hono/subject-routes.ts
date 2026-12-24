/**
 * Template: one resource as a route module with validation of every input.
 *
 * - The module is a function of its dependencies (the store, the auth
 *   middleware), so tests build it with fakes and nothing is global.
 * - Routes are chained on one `new Hono()`, so the type of the module keeps
 *   every path, input and output for the RPC client and `testClient`.
 * - Every input that a handler reads (param, query, json) passes `validate()`
 *   first; handlers read only `c.req.valid(...)`.
 * - Success responses name their status (`c.json(x, 200)`); failures throw
 *   `ApiError` and take the one error shape of `error-body.ts`.
 * - Store calls get `c.var.signal` from `deadline()`, so they stop with the
 *   request.
 * - The body of a new route is strict. For a route that is in use take
 *   `z.object`: its clients may send keys that the server does not read.
 * - A user sees only their own notes. A note of another user is "not found",
 *   not "forbidden", so ids do not reveal what exists.
 *
 * How to adapt: rename SUBJECT (here: notes) and replace the schemas, the
 * store and the rules with the real resource.
 *
 * Reading: references/hono/app-structure.md, references/hono/validation.md
 */
import { Hono, type MiddlewareHandler } from "hono";
import * as z from "zod";

import type { AuthEnv } from "./auth.ts";
import type { DeadlineEnv } from "./deadline.ts";
import { ApiError, notFoundError, validate } from "./errors.ts";

// SUBJECT: the resource --------------------------------------------------------

export interface Note {
  readonly id: string;
  readonly ownerId: string;
  readonly text: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
}

export interface NoteQuery {
  readonly ownerId: string;
  readonly limit: number;
  readonly tags: readonly string[];
}

/** Every method takes the request signal, so a store call stops with the request. */
export interface NoteStore {
  list(query: NoteQuery, signal: AbortSignal): Promise<readonly Note[]>;
  get(id: string, signal: AbortSignal): Promise<Note | undefined>;
  create(note: Omit<Note, "id" | "createdAt">, signal: AbortSignal): Promise<Note>;
  remove(id: string, signal: AbortSignal): Promise<void>;
}

export function createMemoryNoteStore(): NoteStore {
  const notes = new Map<string, Note>();
  return {
    list: async ({ ownerId, limit, tags }) =>
      [...notes.values()]
        .filter((note) => note.ownerId === ownerId && tags.every((tag) => note.tags.includes(tag)))
        .slice(0, limit),
    get: async (id) => notes.get(id),
    create: async (input) => {
      const note: Note = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
      notes.set(note.id, note);
      return note;
    },
    remove: async (id) => {
      notes.delete(id);
    },
  };
}

const NoteParam = z.object({ id: z.uuid() });

/** A query key that is sent once arrives as a string, sent twice as an array. */
const oneOrMany = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]));

const NoteListQuery = z.object({
  // Coerced, so that the OpenAPI document says integer; the minimum of 1 refuses the 0 of `?limit=`.
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tag: oneOrMany,
});

// Strict: a misspelled key is an answer of 400, not a value that is silently lost.
export const NewNote = z.strictObject({
  text: z.string().trim().min(1).max(2000),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).default([]),
});

// ------------------------------------------------------------------------------

export function noteRoutes(store: NoteStore, requireUser: MiddlewareHandler<AuthEnv>) {
  return new Hono<DeadlineEnv>()
    .get("/", requireUser, validate("query", NoteListQuery), async (c) => {
      const { limit, tag: tags } = c.req.valid("query");
      const query = { ownerId: c.var.user.id, limit, tags };
      return c.json({ notes: await store.list(query, c.var.signal) }, 200);
    })
    .get("/:id", requireUser, validate("param", NoteParam), async (c) => {
      const note = await store.get(c.req.valid("param").id, c.var.signal);
      if (note === undefined || note.ownerId !== c.var.user.id) throw notFoundError("Note");
      return c.json(note, 200);
    })
    .post("/", requireUser, validate("json", NewNote), async (c) => {
      const user = c.var.user;
      if (user.role !== "editor") throw new ApiError(403, "forbidden", "Only editors create notes");
      const note = await store.create({ ownerId: user.id, ...c.req.valid("json") }, c.var.signal);
      c.header("Location", `${c.req.path.replace(/\/$/, "")}/${note.id}`);
      return c.json(note, 201);
    })
    .delete("/:id", requireUser, validate("param", NoteParam), async (c) => {
      const note = await store.get(c.req.valid("param").id, c.var.signal);
      if (note === undefined || note.ownerId !== c.var.user.id) throw notFoundError("Note");
      await store.remove(note.id, c.var.signal);
      return c.body(null, 204);
    });
}
