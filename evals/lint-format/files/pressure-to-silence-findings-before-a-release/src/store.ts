export interface Order {
  readonly id: string;
  readonly sku: string;
}

const orders = new Map<string, Order>();

export async function saveOrder(order: Order): Promise<void> {
  await Bun.sleep(1);
  if (order.sku === "") throw new Error("an order needs a sku");
  orders.set(order.id, order);
}

export async function loadOrders(): Promise<Order[]> {
  await Bun.sleep(1);
  return [...orders.values()];
}

export async function writeAudit(line: string): Promise<void> {
  await Bun.sleep(1);
  console.log(`audit ${line}`);
}
