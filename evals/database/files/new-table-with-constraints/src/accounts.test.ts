import { expect, test } from "bun:test";

import { accountRepository } from "./accounts.ts";
import { openDb } from "./db/db.ts";

test("an account can be read after it was created", () => {
  const repository = accountRepository(openDb(":memory:"));
  const created = repository.create("ada@example.com");
  expect(repository.get(created.id)).toEqual(created);
});
