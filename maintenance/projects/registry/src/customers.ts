export interface Customer {
  id: number;
  name: string;
  city: string;
}

function isCustomer(value: unknown): value is Customer {
  if (typeof value !== "object" || value === null) return false;
  const { id, name, city } = value as Record<string, unknown>;
  return typeof id === "number" && typeof name === "string" && typeof city === "string";
}

export async function customersIn(city: string, signal: AbortSignal): Promise<Customer[]> {
  const answer = await fetch(`/api/customers?${new URLSearchParams({ city })}`, { signal });
  if (!answer.ok) throw new Error(`The customers did not load (${answer.status}).`);
  const body: unknown = await answer.json();
  if (!Array.isArray(body) || !body.every(isCustomer))
    throw new Error("The customers came in an unknown form.");
  return body;
}
