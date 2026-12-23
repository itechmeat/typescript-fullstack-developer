/**
 * Template: a stored document with versions and an upgrade chain.
 *
 * Data written months ago is still read today. Each shape the program ever
 * wrote keeps its own schema, frozen. Reading parses any known version and
 * upgrades it step by step to the latest; writing writes the latest, with its
 * version number. A document of an unknown version is refused, never guessed.
 *
 * Use it for JSON columns, files, cache entries, local storage and queued
 * messages that outlive one deployment.
 *
 * How to adapt: edit the SUBJECT block. To change the shape: add a schema
 * for the next version, one upgrade step, one fixture test. Never edit an
 * old version's schema. When old code still runs beside the new, or a rollback
 * is possible, it takes two releases: the first reads the new version and
 * still writes the old one, the second writes the new one.
 *
 * Reading: references/zod/shared-and-stored.md
 * Checked against Zod 4.6.7, TypeScript 7.1.2, Bun 1.5.0.
 */

import * as z from "zod";

// SUBJECT: every version this program has ever written -----------------------

/** Version 1 was written before documents carried a version field. */
const V1 = z.object({ version: z.literal(1).optional(), name: z.string() });

const V2 = z.object({ version: z.literal(2), firstName: z.string(), lastName: z.string() });

const V3 = z.object({
  version: z.literal(3),
  firstName: z.string(),
  lastName: z.string(),
  locale: z.string().min(2),
});

/** The shape the program works with and writes. */
export const Latest = V3;

type V1 = z.output<typeof V1>;
type V2 = z.output<typeof V2>;
export type Profile = z.output<typeof Latest>;

function fromV1(doc: V1): V2 {
  const [firstName = "", ...rest] = doc.name.trim().split(/\s+/);
  return { version: 2, firstName, lastName: rest.join(" ") };
}

function fromV2(doc: V2): Profile {
  return { ...doc, version: 3, locale: "en" };
}

const AnyVersion = z.discriminatedUnion("version", [V1, V2, V3]);

function upgrade(doc: z.output<typeof AnyVersion>): Profile {
  switch (doc.version) {
    case undefined:
    case 1:
      return fromV2(fromV1(doc));
    case 2:
      return fromV2(doc);
    case 3:
      return doc;
    default: {
      const unhandled: never = doc;
      throw new Error(`Unhandled version ${JSON.stringify(unhandled)}`);
    }
  }
}

// ----------------------------------------------------------------------------

/** Reads any known version and returns the latest shape. Throws a ZodError for anything else. */
export function readProfile(raw: unknown): Profile {
  return upgrade(AnyVersion.parse(raw));
}

/** The only way a profile is written: checked against the latest schema. */
export function writeProfile(profile: Profile): string {
  return JSON.stringify(z.encode(Latest, profile));
}
