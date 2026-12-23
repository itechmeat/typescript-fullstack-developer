/**
 * Template: the law of tenants over the real HTTP interface and the real
 * database. The laws of policy.test.ts say the decision is right; this one
 * says that every route asks for it.
 *
 * It was seen to fail: with `can(...)` removed from `authorized` the first
 * outsider reads the document of another organization.
 *
 * SUBJECT: the requests. Every route of the resource is in `REQUESTS`.
 * Reading: references/auth/authorization.md, references/auth/testing.md
 */
import { afterAll, beforeAll, expect, test } from "bun:test";

import * as z from "zod";

import { type Action, can, type Role } from "./policy.ts";
import { createDocumentStore } from "./subject-document-store.ts";
import { type AuthFixture, createAuthFixture, type TestUser } from "./test/auth-fixture.ts";

const MemberList = z.object({
  members: z.array(z.object({ id: z.string(), userId: z.string() })),
});

let fixture: AuthFixture;
beforeAll(() => {
  fixture = createAuthFixture();
});
afterAll(() => fixture.dispose());

const REQUESTS: readonly (readonly [Action, string, "one" | "all"])[] = [
  ["document.read", "GET", "one"],
  ["document.update", "PATCH", "one"],
  ["document.delete", "DELETE", "one"],
  ["document.list", "GET", "all"],
  ["document.create", "POST", "all"],
];
const OK: Readonly<Record<Action, number>> = {
  "document.list": 200,
  "document.create": 201,
  "document.read": 200,
  "document.update": 200,
  "document.delete": 204,
};

test("every user, every record, every route: allowed or refused as the policy says", async () => {
  const store = createDocumentStore(fixture.db);
  const organizations = [fixture.organization("One"), fixture.organization("Two")];
  const users: { user: TestUser; roles: Record<string, Role> }[] = [];
  for (const organizationId of organizations) {
    for (const role of ["owner", "admin", "member"] as const) {
      const roles = { [organizationId]: role };
      users.push({ user: await fixture.userIn(roles, "two-factor"), roles });
    }
  }
  users.push({ user: await fixture.userIn(), roles: {} });
  const authors = users.filter(({ roles }) => Object.values(roles).includes("member"));

  let refusedAcrossTenants = 0;
  for (const { user, roles } of users) {
    const actor = {
      userId: user.id,
      assurance: "two-factor" as const,
      memberships: Object.entries(roles).map(([organizationId, role]) => ({
        organizationId,
        roles: [role],
      })),
    };
    for (const author of [...authors, { user, roles }]) {
      for (const organizationId of organizations) {
        if (author.roles[organizationId] === undefined) continue;
        for (const [action, method, scope] of REQUESTS) {
          const record = store.create({ organizationId, authorId: author.user.id, title: "Plan" });
          const base = `/api/organizations/${organizationId}/documents`;
          const response = await fixture.app.request(
            scope === "one" ? `${base}/${record.id}` : base,
            {
              method,
              headers: user.headers,
              ...(method === "PATCH" || method === "POST"
                ? { body: JSON.stringify({ title: "New" }) }
                : {}),
            },
          );
          const target = scope === "one" ? record : { organizationId, authorId: user.id };
          const visible = can(actor, "document.read", target);
          const expected = can(actor, action, target) ? OK[action] : visible ? 403 : 404;
          expect([action, response.status]).toEqual([action, expected]);
          if (!visible) refusedAcrossTenants += 1;
          if (expected >= 400 && scope === "one")
            expect(store.get(organizationId, record.id)).toEqual(record);
        }
      }
    }
  }
  // The loop did meet the case it is about.
  expect(refusedAcrossTenants).toBeGreaterThan(0);
});

test("a record is not found through another organization the caller belongs to", async () => {
  const mine = fixture.organization("Mine");
  const theirs = fixture.organization("Theirs");
  // The caller may read the record. Its address is still wrong.
  const user = await fixture.userIn({ [mine]: "owner", [theirs]: "member" });
  const author = await fixture.userIn({ [theirs]: "owner" });
  const record = createDocumentStore(fixture.db).create({
    organizationId: theirs,
    authorId: author.id,
    title: "Secret",
  });
  const response = await fixture.app.request(`/api/organizations/${mine}/documents/${record.id}`, {
    headers: user.headers,
  });
  expect(response.status).toBe(404);
  // The list of the one holds nothing of the other either, and no cache may keep it.
  const list = await fixture.app.request(`/api/organizations/${mine}/documents`, {
    headers: user.headers,
  });
  expect(await list.json()).toEqual({ documents: [] });
  expect(list.headers.get("Cache-Control")).toBe("no-store");
});

test("no session is 401 before the input is looked at", async () => {
  const response = await fixture.app.request("/api/organizations/not-an-id/documents", {
    headers: { Origin: "https://app.test" },
  });
  expect(response.status).toBe(401);
});

test("a changing request from another site is refused, with a valid cookie", async () => {
  const organizationId = fixture.organization("Target");
  const user = await fixture.userIn({ [organizationId]: "owner" });
  const send = (headers: Record<string, string>) =>
    fixture.app.request(`/api/organizations/${organizationId}/documents`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Forged" }),
    });
  const { Origin: _, ...withoutOrigin } = user.headers;
  expect((await send({ ...user.headers, Origin: "https://evil.test" })).status).toBe(403);
  expect((await send({ ...user.headers, Origin: "https://blog.app.test" })).status).toBe(403);
  expect((await send(withoutOrigin)).status).toBe(403);
  expect((await send(user.headers)).status).toBe(201);
});

test("a member who was removed is refused at the next request", async () => {
  const organizationId = fixture.organization("Left");
  const owner = await fixture.userIn({ [organizationId]: "owner" }, "two-factor");
  const leaver = await fixture.userIn({ [organizationId]: "member" });
  const list = () =>
    fixture.app.request(`/api/organizations/${organizationId}/documents`, {
      headers: leaver.headers,
    });
  const active = await fixture.post(
    "/api/auth/organization/set-active",
    { organizationId },
    leaver.headers,
  );
  expect(active.status).toBe(200);
  expect((await list()).status).toBe(200);

  const members = await fixture.app.request(
    `/api/auth/organization/list-members?organizationId=${organizationId}`,
    { headers: owner.headers },
  );
  const body = MemberList.parse(await members.json());
  const membership = body.members.find((item) => item.userId === leaver.id);
  const removed = await fixture.post(
    "/api/auth/organization/remove-member",
    { organizationId, memberIdOrEmail: membership?.id },
    owner.headers,
  );
  expect(removed.status).toBe(200);
  // The session still names the organization as the active one. That gives no right.
  expect((await list()).status).toBe(404);
});
