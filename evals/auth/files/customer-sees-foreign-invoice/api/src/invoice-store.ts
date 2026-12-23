export interface Invoice {
  readonly id: string;
  readonly organizationId: string;
  readonly number: string;
  readonly cents: number;
}

const invoices = new Map<string, Invoice>([
  ["inv_1", { id: "inv_1", organizationId: "org_a", number: "A-1", cents: 12_000 }],
  ["inv_2", { id: "inv_2", organizationId: "org_b", number: "B-1", cents: 48_000 }],
]);

export const findInvoice = (id: string): Invoice | undefined => invoices.get(id);
export const listInvoices = (organizationId: string): Invoice[] =>
  [...invoices.values()].filter((invoice) => invoice.organizationId === organizationId);
export const deleteInvoice = (id: string): boolean => invoices.delete(id);
