/**
 * Template: the laws of the policy, for every generated pair of a user and a
 * record. A table of examples cannot show that a refusal has no exception.
 *
 * A law takes the decision as an argument, so the same law also runs on a
 * policy with a seeded fault and must reject it. Without that a law that
 * checks nothing looks the same as a law that holds.
 *
 * SUBJECT: the generators and the laws of your rules. Keep `tenantLaw` and
 * `independenceLaw`.
 * Reading: references/auth/authorization.md
 */
import { expect, test } from "bun:test";

import * as fc from "fast-check";

import {
  ACTIONS,
  type Actor,
  type Assurance,
  can,
  decisionOn,
  isMember,
  NEEDS_TWO_FACTORS,
  type Role,
  ROLES,
  type Target,
} from "./policy.ts";

type Decide = typeof can;

// Few values, so that a user and a record often meet in one organization.
const organizationId = fc.constantFrom("org-a", "org-b", "org-c");
const userId = fc.constantFrom("user-1", "user-2", "user-3");
const action = fc.constantFrom(...ACTIONS);
const roles = fc.uniqueArray(fc.constantFrom(...ROLES), { maxLength: 3 });

const actor: fc.Arbitrary<Actor> = fc.record({
  userId,
  assurance: fc.constantFrom<Assurance>("one-factor", "two-factor"),
  memberships: fc.uniqueArray(fc.record({ organizationId, roles }), {
    selector: (item) => item.organizationId,
    maxLength: 3,
  }),
});
const target: fc.Arbitrary<Target> = fc.record({ organizationId, authorId: userId });

const withRole = (user: string, organization: string, role: Role): Actor => ({
  userId: user,
  assurance: "two-factor",
  memberships: [{ organizationId: organization, roles: [role] }],
});

/** Nobody does anything in an organization they do not belong to. */
const tenantLaw = (decide: Decide) =>
  fc.property(actor, action, target, (who, what, record) => {
    fc.pre(!isMember(who, record.organizationId));
    expect(decide(who, what, record)).toBe(false);
  });

/** Rights in one organization do not depend on the roles in the others. */
const independenceLaw = (decide: Decide) =>
  fc.property(actor, action, target, (who, what, record) => {
    const here = who.memberships.filter((item) => item.organizationId === record.organizationId);
    expect(decide(who, what, record)).toBe(decide({ ...who, memberships: here }, what, record));
  });

/** Who may change or delete a record may also read it. */
const readLaw = (decide: Decide) =>
  fc.property(actor, action, target, (who, what, record) => {
    fc.pre(decide(who, what, record));
    expect(decide(who, "document.read", record)).toBe(true);
  });

/** A plain member changes only what they wrote, and deletes nothing. */
const memberLaw = (decide: Decide) =>
  fc.property(userId, target, (user, record) => {
    const who = withRole(user, record.organizationId, "member");
    expect(decide(who, "document.update", record)).toBe(record.authorId === user);
    expect(decide(who, "document.delete", record)).toBe(false);
  });

/** Whatever the role, such an action never happens in a session with one factor, and only that is missing. */
const assuranceLaw = (decision: typeof decisionOn) =>
  fc.property(actor, action, target, (who, what, record) => {
    const weak = decision({ ...who, assurance: "one-factor" }, what, record);
    const strong = decision({ ...who, assurance: "two-factor" }, what, record);
    const expected = strong === "allowed" && NEEDS_TWO_FACTORS.has(what);
    expect(weak).toBe(expected ? "needs-second-factor" : strong);
  });

test("the assurance law holds", async () => {
  await fc.assert(assuranceLaw(decisionOn));
});
test("the tenant law holds", async () => {
  await fc.assert(tenantLaw(can));
});
test("the independence law holds", async () => {
  await fc.assert(independenceLaw(can));
});
test("the read law holds", async () => {
  await fc.assert(readLaw(can));
});
test("the member law holds", async () => {
  await fc.assert(memberLaw(can));
});

test("the owner may do everything, so the laws are not true of an empty policy", () => {
  const record = { organizationId: "org-a", authorId: "user-2" };
  for (const what of ACTIONS)
    expect(can(withRole("user-1", "org-a", "owner"), what, record)).toBe(true);
});

/** The usual fault: "is an admin" is asked without "of what". */
const adminAnywhere: Decide = (who, what, record) =>
  can(who, what, record) || who.memberships.some((item) => item.roles.includes("admin"));

test("the laws of tenants reject a policy where an admin is an admin everywhere", async () => {
  await expect(fc.assert(tenantLaw(adminAnywhere))).rejects.toThrow();
  await expect(fc.assert(independenceLaw(adminAnywhere))).rejects.toThrow();
});

test("the assurance law rejects a policy that asks administrators only", async () => {
  const adminsOnly: typeof decisionOn = (who, what, record) =>
    who.memberships.some((item) => item.roles.includes("admin"))
      ? decisionOn(who, what, record)
      : decisionOn({ ...who, assurance: "two-factor" }, what, record);
  await expect(fc.assert(assuranceLaw(adminsOnly), { numRuns: 2_000 })).rejects.toThrow();
});

test("the member law rejects a policy without the check of the author", async () => {
  const anyoneUpdates: Decide = (who, what, record) =>
    can(who, what, record) || (what === "document.update" && isMember(who, record.organizationId));
  await expect(fc.assert(memberLaw(anyoneUpdates))).rejects.toThrow();
});
