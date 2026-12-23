import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { ordersQuery, type OrderFilter } from "../../order-queries.ts";

export const Route = createFileRoute("/orders/")({ component: OrdersPage });

function OrdersPage() {
  const [status, setStatus] = useState<OrderFilter["status"]>("all");
  const [sort, setSort] = useState<OrderFilter["sort"]>("newest");
  const [page, setPage] = useState(1);
  const { data } = useQuery(ordersQuery({ status, sort, page }));

  return (
    <main>
      <h1>Orders</h1>
      <label>
        Status{" "}
        <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
          <option value="all">All</option>
          <option value="open">Open</option>
          <option value="paid">Paid</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
      <label>
        Sort{" "}
        <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="total">Total</option>
        </select>
      </label>
      <ul>
        {data?.orders.map((order) => (
          <li key={order.id}>
            {order.customer}: {order.status}
          </li>
        ))}
      </ul>
      <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
        Previous
      </button>
      <button type="button" disabled={page === data?.pages} onClick={() => setPage(page + 1)}>
        Next
      </button>
    </main>
  );
}
