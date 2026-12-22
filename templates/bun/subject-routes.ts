/**
 * Template: a route module for Bun.serve with input validation.
 *
 * The module exports a function that returns a routes object; the server
 * spreads it into `routes`. Handlers throw HttpError for expected failures
 * and the server's `error` handler turns them into responses
 * (templates/bun/errors.ts). Bun's router does no validation, has no
 * optional parameters and no trailing-slash matching
 * (references/bun/http-server.md).
 *
 * How to adapt:
 * 1. Rename SUBJECT (here: "notes") in the paths, the types and the store.
 * 2. Replace `parseNoteInput` with the checks of the real input. A schema
 *    library can replace the hand-written checks; keep the 400 on failure.
 * 3. Replace the in-memory store with the real one behind the same interface.
 */
import type { BunRequest } from "bun";

import { type ErrorDetail, invalidInput, notFound, readJson } from "./errors.ts";

// SUBJECT: the resource ---------------------------------------------------------

export interface Note {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface NoteInput {
  readonly title: string;
  readonly body: string;
}

export interface NoteStore {
  list(): readonly Note[];
  get(id: string): Note | undefined;
  create(input: NoteInput): Note;
  delete(id: string): boolean;
}

const TITLE_MAX = 200;
const BODY_MAX = 10_000;

/** Turns an unknown body into a NoteInput, or throws a 400 that lists every problem. */
export function parseNoteInput(value: unknown): NoteInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidInput("Invalid note", [
      { path: "", code: "invalid_type", message: "must be a JSON object" },
    ]);
  }
  const details: ErrorDetail[] = [];
  const report = (path: string, code: string, message: string): void => {
    details.push({ path, code, message });
  };
  const title =
    "title" in value && typeof value.title === "string" ? value.title.trim() : undefined;
  const body = "body" in value && typeof value.body === "string" ? value.body : undefined;
  if (title === undefined) report("/title", "invalid_type", "must be a string");
  else if (title === "") report("/title", "too_small", "must not be empty");
  else if (title.length > TITLE_MAX) {
    report("/title", "too_big", `must be at most ${TITLE_MAX} characters`);
  }
  if (body === undefined) report("/body", "invalid_type", "must be a string");
  else if (body.length > BODY_MAX) {
    report("/body", "too_big", `must be at most ${BODY_MAX} characters`);
  }
  if (details.length > 0 || title === undefined || body === undefined) {
    throw invalidInput("Invalid note", details);
  }
  return { title, body };
}

export function createMemoryNoteStore(): NoteStore {
  const notes = new Map<string, Note>();
  return {
    list: () => [...notes.values()],
    get: (id) => notes.get(id),
    create: (input) => {
      const note: Note = { id: Bun.randomUUIDv7(), ...input, createdAt: new Date().toISOString() };
      notes.set(note.id, note);
      return note;
    },
    delete: (id) => notes.delete(id),
  };
}

export function noteRoutes(store: NoteStore) {
  return {
    "/api/notes": {
      GET: () => Response.json(store.list()),
      POST: async (req: BunRequest<"/api/notes">) => {
        const note = store.create(parseNoteInput(await readJson(req)));
        return Response.json(note, { status: 201, headers: { Location: `/api/notes/${note.id}` } });
      },
    },
    "/api/notes/:id": {
      GET: (req: BunRequest<"/api/notes/:id">) => {
        const note = store.get(req.params.id);
        if (note === undefined) throw notFound(`No note ${req.params.id}`);
        return Response.json(note);
      },
      DELETE: (req: BunRequest<"/api/notes/:id">) => {
        if (!store.delete(req.params.id)) throw notFound(`No note ${req.params.id}`);
        return new Response(null, { status: 204 });
      },
    },
  };
}
