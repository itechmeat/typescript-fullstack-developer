export interface Line {
  readonly sku: string;
  readonly unitCents: number;
  readonly quantity: number;
}

export interface Order {
  readonly id: string;
  readonly lines: readonly Line[];
  readonly totalCents: number;
}

export function placeOrder(id: string, lines: readonly Line[]): Order {
  if (lines.length === 0) throw new Error("an order needs a line");
  const totalCents = lines.reduce((sum, line) => sum + line.unitCents * line.quantity, 0);
  return { id, lines, totalCents };
}
