/**
 * Template: one contract module shared by the server and the client.
 *
 * It imports only Zod: no database, no server code, no browser code, so
 * both sides can import it and a bundler keeps nothing else. A value that
 * has no JSON form (a Date, a bigint) crosses the wire through a codec, so
 * one schema both reads the wire form and writes it back.
 *
 * How to adapt: edit the SUBJECT block. Keep request schemas strict and
 * response schemas stripping (references/zod/objects-and-unions.md). Exported
 * schemas have inferred types: a library package that turns on
 * `isolatedDeclarations` must turn it off for them.
 *
 * Reading: references/zod/shared-and-stored.md, references/zod/types-and-inference.md
 * Checked against Zod 4.6.7, TypeScript 7.1.2, Bun 1.5.0.
 */

import * as z from "zod";

/** ISO 8601 text with seconds and a Z offset on the wire, a Date in code. */
export const IsoDateTime = z.codec(z.iso.datetime(), z.date(), {
  decode: (text) => new Date(text),
  encode: (date) => date.toISOString(),
});

// SUBJECT: the resources of this API ----------------------------------------

/** An id that only a parse can produce: a plain string is not a UserId. */
export const UserId = z.uuid().brand<"UserId">();
export type UserId = z.output<typeof UserId>;

/**
 * A hand-declared public type, proven equal to the schema's output by
 * z.toZod: an extra, missing or differently typed field is a compile error.
 * Use this only where the type is a published contract; infer elsewhere.
 */
export interface NewUser {
  email: string;
  name: string;
  newsletter: boolean;
}

/** What a client sends. Strict: an unknown field is a client bug, reported as such. */
export const CreateUserRequest = z.toZod<NewUser>()(
  z.strictObject({
    email: z.email(),
    name: z.string().trim().min(1).max(100),
    newsletter: z.boolean().default(false),
  }),
);

/** What the server answers. Stripping: a newer server may add fields without breaking older clients. */
export const User = z.object({
  id: UserId,
  email: z.email(),
  name: z.string(),
  createdAt: IsoDateTime,
});

// ----------------------------------------------------------------------------

/** The form a client fills: `newsletter` may be left out. */
export type CreateUserInput = z.input<typeof CreateUserRequest>;
/** The value the server works with: defaults applied, text trimmed. */
export type CreateUser = z.output<typeof CreateUserRequest>;
/** The object in code, with a Date. */
export type User = z.output<typeof User>;
/** The JSON on the wire, with ISO text. */
export type UserJson = z.input<typeof User>;
