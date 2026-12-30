import type { Check } from "./lib.ts";
import { ordersPage } from "./orders-page.ts";

export const check: Check = async (work) => {
  // The page of the customers belongs to the other task.
  const { R8: _customers, ...found } = await ordersPage(work);
  return found;
};
