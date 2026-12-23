import { formatMoney } from "@shop/ui";

export interface Bill {
  readonly id: string;
  readonly customer: string;
  readonly cents: number;
  readonly changedAt: string;
}

export function BillingList({ bills }: { readonly bills: readonly Bill[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Customer</th>
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody>
        {bills.map((bill) => (
          <tr key={bill.id}>
            <td>{bill.customer}</td>
            <td>{formatMoney(bill.cents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
