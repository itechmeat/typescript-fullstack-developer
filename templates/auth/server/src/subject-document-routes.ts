/**
 * Template: protected routes of a tenant's records.
 *
 * Every handler has the same three steps: load the record inside the
 * organization of the address, ask the policy, act. Two different answers:
 * - the record is not visible to the caller: 404, the same as for an id that
 *   does not exist, so nobody can find out which ids exist;
 * - the caller may read it but not do this: 403. When only the second factor
 *   is missing the code says so, and the page offers to sign in with one.
 *
 * The author of a new record is the signed-in user, never a field of the
 * body.
 *
 * SUBJECT: the resource. Reading: references/auth/authorization.md
 */
import { Hono, type MiddlewareHandler } from "hono";
import * as z from "zod";

import { ApiError, notFoundError, validate } from "./errors.ts";
import { type Action, type Actor, can, decisionOn } from "./policy.ts";
import type { SessionEnv } from "./require-session.ts";
import type { Document, DocumentStore } from "./subject-document-store.ts";

const InOrganization = z.object({ organizationId: z.uuid() });
const OneDocument = InOrganization.extend({ id: z.uuid() });
const Title = z.strictObject({ title: z.string().trim().min(1).max(200) });

const toBody = ({ id, authorId, title, createdAt }: Document) => ({
  id,
  authorId,
  title,
  createdAt: createdAt.toISOString(),
});

export function documentRoutes(
  store: DocumentStore,
  requireSession: MiddlewareHandler<SessionEnv>,
) {
  /** The record, if the caller may do `action` with it. */
  const authorized = (
    actor: Actor,
    action: Action,
    { organizationId, id }: z.output<typeof OneDocument>,
  ): Document => {
    const document = store.get(organizationId, id);
    if (document === undefined || !can(actor, "document.read", document))
      throw notFoundError("Document");
    const decision = decisionOn(actor, action, document);
    if (decision === "needs-second-factor")
      throw new ApiError(403, "two_factor_required", "Sign in again with a second factor");
    if (decision === "refused")
      throw new ApiError(403, "forbidden", "You may read this document but not change it");
    return document;
  };

  return new Hono()
    .get("/", requireSession, validate("param", InOrganization), (c) => {
      const { organizationId } = c.req.valid("param");
      if (!can(c.var.actor, "document.list", { organizationId }))
        throw notFoundError("Organization");
      return c.json({ documents: store.list(organizationId).map(toBody) }, 200);
    })
    .post("/", requireSession, validate("param", InOrganization), validate("json", Title), (c) => {
      const { organizationId } = c.req.valid("param");
      const authorId = c.var.user.id;
      if (!can(c.var.actor, "document.create", { organizationId, authorId }))
        throw notFoundError("Organization");
      const { title } = c.req.valid("json");
      return c.json(toBody(store.create({ organizationId, authorId, title })), 201);
    })
    .get("/:id", requireSession, validate("param", OneDocument), (c) =>
      c.json(toBody(authorized(c.var.actor, "document.read", c.req.valid("param"))), 200),
    )
    .patch("/:id", requireSession, validate("param", OneDocument), validate("json", Title), (c) => {
      const { organizationId, id } = authorized(
        c.var.actor,
        "document.update",
        c.req.valid("param"),
      );
      const renamed = store.rename(organizationId, id, c.req.valid("json").title);
      if (renamed === undefined) throw notFoundError("Document");
      return c.json(toBody(renamed), 200);
    })
    .delete("/:id", requireSession, validate("param", OneDocument), (c) => {
      const document = authorized(c.var.actor, "document.delete", c.req.valid("param"));
      store.remove(document.organizationId, document.id);
      return c.body(null, 204);
    });
}
