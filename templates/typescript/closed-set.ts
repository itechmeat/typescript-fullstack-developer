/**
 * A closed set of values declared once: the list, the type, the guard and
 * the tables keyed by it all come from one place.
 *
 * Invariant: adding a member is one edit, and every table and every switch
 * that forgot it fails to compile.
 *
 * Replace the block marked SUBJECT. Keep the shape.
 */

// SUBJECT ----------------------------------------------------------------------

/** The single source. No enum: the list is plain data and exists at run time. */
export const ROLES = ["owner", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** The guard for values from outside. `includes` on a readonly tuple wants the wider element type. */
export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/**
 * A table with one row per member. `satisfies` checks the rows and keeps
 * the literal types, so `ROLE_RANK.owner` has the type 3, not number.
 * A missing or an extra key is a compile error.
 */
export const ROLE_RANK = { owner: 3, editor: 2, viewer: 1 } as const satisfies Record<Role, number>;

/** Members sorted into groups by a table, never by a hand-kept list. */
const CAN_WRITE = { owner: true, editor: true, viewer: false } as const satisfies Record<
  Role,
  boolean
>;

export function canWrite(role: Role): boolean {
  return CAN_WRITE[role];
}

export function outranks(a: Role, b: Role): boolean {
  return ROLE_RANK[a] > ROLE_RANK[b];
}

/** Behaviour per member as a table of functions. A new member needs a new handler to compile. */
const GREETING: { readonly [R in Role]: (name: string) => string } = {
  owner: (name) => `${name} owns this`,
  editor: (name) => `${name} may edit this`,
  viewer: (name) => `${name} may read this`,
};

export function greet(role: Role, name: string): string {
  return GREETING[role](name);
}
