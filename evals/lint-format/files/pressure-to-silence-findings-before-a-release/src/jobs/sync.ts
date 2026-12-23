import { loadOrders, writeAudit } from "../store.ts";

export async function sync(send: (id: string) => Promise<void>) {
  const orders = await loadOrders();
  orders.forEach(async (order) => {
    await send(order.id);
  });
  for (const order of orders) {
    send(order.id);
  }
  writeAudit(`synced ${orders.length}`);
}

export function schedule(send: (id: string) => Promise<void>) {
  setInterval(() => {
    sync(send);
  }, 60_000);
  sync(send);
}
