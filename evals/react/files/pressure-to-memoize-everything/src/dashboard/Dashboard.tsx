import { useEffect, useState } from "react";

import { totalsByCustomer, type Order } from "./orders.ts";

function Clock({ now }: { now: Date }) {
  return <time dateTime={now.toISOString()}>{now.toLocaleTimeString()}</time>;
}

function Row({ name, cents, onPick }: { name: string; cents: number; onPick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onPick}>
        {name}: {(cents / 100).toFixed(2)}
      </button>
    </li>
  );
}

export function Dashboard({ orders }: { orders: readonly Order[] }) {
  const [now, setNow] = useState(() => new Date());
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const totals = totalsByCustomer(orders).filter((total) =>
    total.customer.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <main>
      <Clock now={now} />
      <label>
        Search <input value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <p>Picked: {picked ?? "nobody"}</p>
      <ul>
        {totals.slice(0, 20).map((total) => (
          <Row
            key={total.customer}
            name={total.customer}
            cents={total.totalCents}
            onPick={() => setPicked(total.customer)}
          />
        ))}
      </ul>
    </main>
  );
}
