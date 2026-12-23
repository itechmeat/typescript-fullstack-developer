export interface Order {
  readonly total: number;
  readonly discount: number;
  readonly express: boolean;
}

export function shippingCost(order: Order): number {
  const goods = Math.round(order.total - order.discount);
  if (order.express) return goods >= 100 ? 0 : 9.99;
  return goods >= 50 ? 0 : 4.99;
}
