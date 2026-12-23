import type { TaxRate } from "../adapters/tax-client.ts";

export interface InvoiceLine {
  readonly netCents: number;
  readonly rate: TaxRate;
}

export function grossCents(lines: readonly InvoiceLine[]): number {
  return lines.reduce(
    (sum, line) => sum + line.netCents + Math.round((line.netCents * line.rate.percent) / 100),
    0,
  );
}
