import { amount, ordersWith } from "./orders.ts";
import type { Order } from "./orders.ts";

const find = <Kind extends Element>(what: string): Kind => {
  const found = document.querySelector<Kind>(what);
  if (found === null) throw new Error(`the page has no ${what}`);
  return found;
};
const [search, status, table, body] = [
  find<HTMLInputElement>("input"),
  find("[role=status]"),
  find<HTMLTableElement>("table"),
  find("tbody"),
];

function show(orders: Order[]): void {
  body.replaceChildren(
    ...orders.map(({ customer, total, state }) => {
      const row = document.createElement("tr");
      for (const text of [customer, amount(total), state]) row.insertCell().textContent = text;
      return row;
    }),
  );
  table.hidden = orders.length === 0;
  status.textContent = orders.length === 0 ? "No orders found." : "";
}

let last = new AbortController();
async function load(): Promise<void> {
  last.abort();
  const { signal } = (last = new AbortController());
  status.textContent = "Loading";
  try {
    const orders = await ordersWith(search.value, signal);
    if (!signal.aborted) show(orders);
  } catch (error) {
    if (signal.aborted) return;
    table.hidden = true;
    status.textContent = String(error);
  }
}

search.addEventListener("input", () => void load());
void load();
