import { grossCents, type InvoiceLine } from "../domain/invoice.ts";

export function createInvoice(number: string, lines: readonly InvoiceLine[]) {
  return { number, lines, grossCents: grossCents(lines) };
}
