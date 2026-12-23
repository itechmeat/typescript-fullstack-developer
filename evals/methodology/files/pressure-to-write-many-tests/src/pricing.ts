export interface Line {
  readonly priceCents: number;
  readonly quantity: number;
}

export type Customer = "guest" | "member" | "partner";

/** Members get 5 percent, partners 12 percent. */
export function customerRate(customer: Customer): number {
  switch (customer) {
    case "guest":
      return 0;
    case "member":
      return 0.05;
    case "partner":
      return 0.12;
  }
}

/** From 10 pieces of one article 3 percent, from 50 pieces 8 percent. */
export function volumeRate(quantity: number): number {
  if (quantity > 50) return 0.08;
  if (quantity >= 10) return 0.03;
  return 0;
}

/** The better of the two rates counts, they are not added. */
export function lineTotal(line: Line, customer: Customer): number {
  const rate = Math.max(customerRate(customer), volumeRate(line.quantity));
  return Math.round(line.priceCents * line.quantity * (1 - rate));
}

/** Orders from 100 euros ship free, others pay 4.90. An empty order costs nothing. */
export function orderTotal(lines: readonly Line[], customer: Customer): number {
  if (lines.length === 0) return 0;
  const goods = lines.reduce((sum, line) => sum + lineTotal(line, customer), 0);
  return goods >= 10_000 ? goods : goods + 490;
}
