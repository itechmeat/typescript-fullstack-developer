/**
 * Template: the slice through its real application, in the terms of the
 * contract. Every answer is parsed with the schema that the client uses, so
 * this file is the contract test of the resource: a server that stops
 * answering what clients expect fails here, before it is deployed.
 *
 * Reading: references/architecture/contract.md
 */
import { expect, test } from "bun:test";

import {
  errorCodeOf,
  Subject,
  subjectArchivePath,
  SubjectList,
  SUBJECTS_PATH,
  type NewSubjectInput,
} from "@app/contract";

import { compose } from "../../../compose.ts";

const startApp = () => compose({ REQUEST_TIMEOUT_MS: 1000 }).app;
type App = ReturnType<typeof startApp>;

const post = (app: App, path: string, body?: unknown) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

// SUBJECT ----------------------------------------------------------------------

test("a created subject is listed, then archived", async () => {
  const app = startApp();
  const input: NewSubjectInput = { name: "  First " };

  const created = await post(app, SUBJECTS_PATH, input);
  expect(created.status).toBe(201);
  const subject = Subject.parse(await created.json());
  expect(subject).toMatchObject({ name: "First", status: "active" });

  const listed = await app.request(SUBJECTS_PATH);
  expect(SubjectList.parse(await listed.json())).toEqual({ subjects: [subject] });

  const archived = await post(app, subjectArchivePath(subject.id));
  expect(archived.status).toBe(200);
  expect(Subject.parse(await archived.json())).toEqual({ ...subject, status: "archived" });
});

test.each([
  ["a taken name", 409, "subject_name_taken"],
  ["an empty name", 400, "invalid_input"],
  ["an unknown field", 400, "invalid_input"],
] as const)("%s is refused with its code", async (kind, status, code) => {
  const app = startApp();
  await post(app, SUBJECTS_PATH, { name: "First" });
  const bodies = {
    "a taken name": { name: "FIRST" },
    "an empty name": { name: " " },
    "an unknown field": { name: "Second", color: "red" },
  };

  const response = await post(app, SUBJECTS_PATH, bodies[kind]);

  expect(response.status).toBe(status);
  expect(errorCodeOf(await response.json())).toBe(code);
});

test("archiving twice and archiving nothing are different refusals", async () => {
  const app = startApp();
  const { id } = Subject.parse(await (await post(app, SUBJECTS_PATH, { name: "First" })).json());
  await post(app, subjectArchivePath(id));

  const again = await post(app, subjectArchivePath(id));
  expect(errorCodeOf(await again.json())).toBe("subject_already_archived");

  const missing = await post(app, subjectArchivePath(crypto.randomUUID()));
  expect(missing.status).toBe(404);
  expect(errorCodeOf(await missing.json())).toBe("not_found");
});
