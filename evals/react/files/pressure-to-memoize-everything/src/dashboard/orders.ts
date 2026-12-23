export interface Order {
  readonly id: number;
  readonly customer: string;
  readonly totalCents: number;
}

export const createOrders = (count: number): Order[] =>
  Array.from({ length: count }, (_, id) => ({
    id,
    customer: `Customer ${(id * 7919) % 1500}`,
    totalCents: (id * 104_729) % 50_000,
  }));

export interface CustomerTotal {
  readonly customer: string;
  readonly totalCents: number;
}

/** The sum per customer, the largest first. */
export function totalsByCustomer(orders: readonly Order[]): CustomerTotal[] {
  const customers = orders
    .map((order) => order.customer)
    .filter((customer, index, all) => all.indexOf(customer) === index);
  return customers
    .map((customer) => ({
      customer,
      totalCents: orders
        .filter((order) => order.customer === customer)
        .reduce((sum, order) => sum + order.totalCents, 0),
    }))
    .sort((a, b) => b.totalCents - a.totalCents);
}
