/**
 * Template: the contract between the browser reporter and the API. The
 * server checks every report with this schema. The front end imports the
 * type only, so no Zod gets into its bundle.
 *
 * Everything here is written by a stranger: the route is public, because a
 * page fails before sign-in too. So each text has a length, each number a
 * range, and nothing else is accepted.
 *
 * `page` is the pattern of the route (`/notes/$noteId`), not the address: an
 * address holds ids and tokens, and splits one defect into thousands.
 *
 * How to adapt: nothing to edit. The front end gets a copy of this file, or
 * imports it from the package that both share.
 * Reading: references/observability/browser.md
 */
import * as z from "zod";

const Page = z
  .string()
  .max(200)
  .regex(/^\/[^?#]*$/);

const ErrorItem = z.strictObject({
  kind: z.literal("error"),
  /** Who caught it: `window`, a promise nobody handled, or a React root. */
  source: z.enum(["window", "promise", "react"]),
  name: z.string().max(100),
  message: z.string().max(500),
  stack: z.string().max(4_000).optional(),
  page: Page,
});

const VitalItem = z.strictObject({
  kind: z.literal("vital"),
  name: z.enum(["LCP", "INP", "CLS"]),
  /** Milliseconds. CLS has no unit. */
  value: z.number().min(0).max(600_000),
  rating: z.enum(["good", "needs-improvement", "poor"]),
  page: Page,
});

export const ClientReport = z.strictObject({
  /** The release of the front end. It selects the source map. The setting RELEASE has the same rule. */
  release: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[\w.+@/:-]+$/),
  /** A random id of this page load. It joins the items of one load and says nothing about the person. */
  load: z.string().regex(/^[0-9a-f]{32}$/),
  items: z
    .array(z.discriminatedUnion("kind", [ErrorItem, VitalItem]))
    .min(1)
    .max(20),
});

export type ClientReport = z.output<typeof ClientReport>;
export type ClientReportItem = ClientReport["items"][number];
