import { config } from "../config.ts";
import { openDatabase } from "./client.ts";
import { activity, members, orgs, projects, sessions, tasks } from "./schema.ts";

const db = openDatabase(config.databasePath);
const passwordHash = await Bun.password.hash("password");
const nextYear = new Date(Date.now() + 365 * 86_400_000);

for (const [n, name] of ["Acme", "Birch"].entries()) {
  const orgId = `org_${n + 1}`;
  const timeZone = n === 0 ? "Europe/Berlin" : "America/New_York";
  db.insert(orgs).values({ id: orgId, name, plan: "team", timeZone, credits: 100 }).run();
  for (const role of ["admin", "member"] as const) {
    const id = `${orgId}_${role}`;
    const email = `${role}@${name.toLowerCase()}.example`;
    db.insert(members)
      .values({ id, orgId, name: `${name} ${role}`, email, passwordHash, role })
      .run();
    db.insert(sessions)
      .values({ token: `dev-${id}`, memberId: id, expiresAt: nextYear })
      .run();
  }
  for (const title of ["Website", "Warehouse"]) {
    const id = `${orgId}_${title.toLowerCase()}`;
    db.insert(projects)
      .values({ id, orgId, ownerId: `${orgId}_admin`, name: title })
      .run();
    db.insert(tasks)
      .values({ id: `${id}_1`, projectId: id, title: "Write the plan" })
      .run();
    db.insert(activity)
      .values({ id: `${id}_a`, orgId, text: `${title} was created`, at: new Date() })
      .run();
  }
}
console.log("seeded two organisations, for example with the cookie session=dev-org_1_admin");
