import { createFileRoute } from "@tanstack/react-router";

interface Invoice {
  readonly id: string;
  readonly total: string;
}

export const Route = createFileRoute("/billing")({
  loader: async (): Promise<Invoice[]> => {
    const response = await fetch("/api/invoices");
    if (!response.ok) throw new Error(`invoices: ${response.status}`);
    return (await response.json()) as Invoice[];
  },
  component: Billing,
});

function Billing() {
  const invoices = Route.useLoaderData();
  return (
    <>
      <h1>Billing</h1>
      <ul>
        {invoices.map((invoice) => (
          <li key={invoice.id}>{invoice.total}</li>
        ))}
      </ul>
    </>
  );
}
