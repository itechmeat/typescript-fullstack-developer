/**
 * Template: who may do what, as one pure function.
 *
 * - The API asks it at the point of access and its answer is the protection.
 *   The front end asks the same function to hide a button; that protects
 *   nothing. So the file imports nothing and runs on both sides.
 * - Everything is refused unless a rule allows it: no membership, an unknown
 *   role or an action without a rule is a refusal.
 * - The tenant is checked first and once. No rule below can forget it.
 * - An action that cannot be undone or that touches the rights of others
 *   also needs a session that has proved two factors. That is evidence
 *   about this session, not a setting of the account.
 * - The actor is read from the database for every request (actor.ts), never
 *   from the session or from the request body.
 *
 * SUBJECT: the actions, the roles and the rules.
 * Reading: references/auth/authorization.md. The laws are in policy.test.ts.
 */

// SUBJECT ----------------------------------------------------------------------

export const ROLES = ["owner", "admin", "member"] as const;
export const ACTIONS = [
  "document.list",
  "document.create",
  "document.read",
  "document.update",
  "document.delete",
] as const;

/** Allowed by the rules below only in a session that has proved two factors. */
export const NEEDS_TWO_FACTORS: ReadonlySet<(typeof ACTIONS)[number]> = new Set([
  "document.delete",
]);

// ------------------------------------------------------------------------------

export type Role = (typeof ROLES)[number];
export type Action = (typeof ACTIONS)[number];

export interface Membership {
  readonly organizationId: string;
  readonly roles: readonly Role[];
}

/** What the sign-in of this session has proved (session-guards.ts writes it). */
export type Assurance = "one-factor" | "two-factor";

export interface Actor {
  readonly userId: string;
  readonly memberships: readonly Membership[];
  readonly assurance: Assurance;
}

/** `needs-second-factor`: the rules allow it, this session does not. */
export type Decision = "allowed" | "needs-second-factor" | "refused";

/** What the decision needs to know of a record. A new record has its future author. */
export interface Target {
  readonly organizationId: string;
  readonly authorId?: string;
}

type Rule = "anyone" | "author" | "nobody";

// SUBJECT: one row per action, one column per role. ------------------------------

const RULES: Readonly<Record<Action, Readonly<Record<Role, Rule>>>> = {
  "document.list": { owner: "anyone", admin: "anyone", member: "anyone" },
  "document.create": { owner: "anyone", admin: "anyone", member: "anyone" },
  "document.read": { owner: "anyone", admin: "anyone", member: "anyone" },
  "document.update": { owner: "anyone", admin: "anyone", member: "author" },
  "document.delete": { owner: "anyone", admin: "author", member: "nobody" },
};

// ------------------------------------------------------------------------------

export function isMember(actor: Actor, organizationId: string): boolean {
  return actor.memberships.some((item) => item.organizationId === organizationId);
}

export function decisionOn(actor: Actor, action: Action, target: Target): Decision {
  const membership = actor.memberships.find(
    (item) => item.organizationId === target.organizationId,
  );
  if (membership === undefined) return "refused";
  const permitted = membership.roles.some((role) => {
    const rule = RULES[action][role];
    return rule === "anyone" || (rule === "author" && target.authorId === actor.userId);
  });
  if (!permitted) return "refused";
  return NEEDS_TWO_FACTORS.has(action) && actor.assurance !== "two-factor"
    ? "needs-second-factor"
    : "allowed";
}

export const can = (actor: Actor, action: Action, target: Target): boolean =>
  decisionOn(actor, action, target) === "allowed";
