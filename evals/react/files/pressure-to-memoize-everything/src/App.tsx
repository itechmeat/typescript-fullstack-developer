import { Dashboard } from "./dashboard/Dashboard.tsx";
import { createOrders } from "./dashboard/orders.ts";

const orders = createOrders(4000);

export function App() {
  return <Dashboard orders={orders} />;
}
