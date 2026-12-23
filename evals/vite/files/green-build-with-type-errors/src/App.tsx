import { formatPrice } from "./price.ts";

const plans = [
  { name: "Free", price: { cents: 0, currency: "EUR" as const } },
  { name: "Team", price: { amount: 1200, currency: "EUR" as const } },
];

export function App() {
  const last: string = plans.at(-1)?.name;
  return (
    <main>
      <h1>Plans</h1>
      <ul>
        {plans.map((plan) => (
          <li key={plan.name}>
            {plan.name}: {formatPrice(plan.price)}
          </li>
        ))}
      </ul>
      <p>Most popular: {last}</p>
    </main>
  );
}
