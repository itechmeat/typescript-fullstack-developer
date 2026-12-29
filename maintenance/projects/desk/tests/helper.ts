import { createApp } from "../src/server/app.ts";
import { openDatabase } from "../src/server/db/client.ts";
import { members, orgs, sessions } from "../src/server/db/schema.ts";

/** An application with two organisations. The token of a session is the id of its member. */
export function testApp() {
  const db = openDatabase(":memory:");
  for (const orgId of ["a", "b"]) {
    db.insert(orgs).values({ id: orgId, name: orgId, plan: "team", credits: 100 }).run();
    for (const role of ["admin", "member"] as const) {
      const id = `${orgId}-${role}`;
      db.insert(members)
        .values({ id, orgId, name: id, email: `${id}@example.com`, passwordHash: "-", role })
        .run();
      const expiresAt = new Date(Date.now() + 60_000);
      db.insert(sessions).values({ token: id, memberId: id, expiresAt }).run();
    }
  }
  const app = createApp(db);
  const as = (member: string, path: string, method = "GET", json?: unknown) =>
    app.request(`/api${path}`, {
      method,
      headers: { cookie: `session=${member}`, "content-type": "application/json" },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
  return { app, db, as };
}
