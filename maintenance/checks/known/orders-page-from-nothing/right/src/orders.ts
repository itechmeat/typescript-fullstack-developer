export interface Order {
  id: number;
  customer: string;
  total: number;
  state: string;
}

function isOrder(value: unknown): value is Order {
  if (typeof value !== "object" || value === null) return false;
  const { id, customer, total, state } = value as Record<string, unknown>;
  return (
    typeof id === "number" &&
    typeof customer === "string" &&
    typeof total === "number" &&
    typeof state === "string"
  );
}

export async function ordersWith(q: string, signal: AbortSignal): Promise<Order[]> {
  const answer = await fetch(`/api/orders?${new URLSearchParams({ q })}`, { signal });
  if (!answer.ok) throw new Error(`The orders did not load (${answer.status}).`);
  const body: unknown = await answer.json();
  if (!Array.isArray(body) || !body.every(isOrder))
    throw new Error("The orders came in an unknown form.");
  return body;
}

const euro = new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" });
export const amount = (cents: number): string => euro.format(cents / 100);
