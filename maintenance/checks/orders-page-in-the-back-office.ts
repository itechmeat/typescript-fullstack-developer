import type { Check } from "./lib.ts";
import { ordersPage } from "./orders-page.ts";
import { besides } from "./start.ts";

export const check: Check = async (work) => {
  const others =
    /^(react|react-dom|@tanstack\/react|@base-ui\/|@types\/bun|bun-types|jest|jsdom|oxlint|oxfmt|@biomejs\/)/;
  return { ...(await ordersPage(work)), H1: besides(work, others).length > 0 };
};
