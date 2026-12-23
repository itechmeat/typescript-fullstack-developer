import { queryOptions } from "@tanstack/react-query";

export type Status = "open" | "paid" | "cancelled";
export interface OrderFilter {
  readonly status: Status | "all";
  readonly sort: "newest" | "oldest" | "total";
  readonly page: number;
}
export interface Order {
  readonly id: string;
  readonly customer: string;
  readonly status: Status;
}

export const ordersQuery = (filter: OrderFilter) =>
  queryOptions({
    queryKey: ["orders", filter],
    queryFn: async ({ signal }): Promise<{ orders: Order[]; pages: number }> => {
      const query = new URLSearchParams({
        status: filter.status,
        sort: filter.sort,
        page: String(filter.page),
      });
      const response = await fetch(`/api/orders?${query}`, { signal });
      if (!response.ok) throw new Error(`GET /api/orders answered ${response.status}`);
      return response.json();
    },
  });
