import { Router } from "express";

import { createLedger } from "./ledger.ts";
import type { Database } from "./ledger.ts";

export function transfers(db: Database): Router {
  const router = Router();
  const ledger = createLedger(db);

  router.post("/transfers", (request, response) => {
    const { status, body } = ledger.transfer(request.body);
    response.status(status).json(body);
  });

  router.get("/members/:id/transfers", (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || !ledger.known(id))
      response.status(404).json({ error: "not_found" });
    else response.json(ledger.history(id));
  });

  return router;
}
