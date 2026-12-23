export interface Order {
  readonly id: string;
  readonly accountId: string;
  status: "open" | "shipped";
}

const orders = new Map<string, Order>([["o1", { id: "o1", accountId: "acc1", status: "open" }]]);

export function shipOrder(id: string): Order {
  const order = orders.get(id);
  if (order === undefined) throw new Error(`no order ${id}`);
  order.status = "shipped";
  return order;
}
