import { join } from "node:path";

export type Service = "export" | "report";

/** The price of a service in credits. The file is replaced while the server runs, so it is read each time. */
export async function priceOf(service: Service): Promise<number> {
  const prices: Record<Service, number> = await Bun.file(
    join(import.meta.dir, "prices.json"),
  ).json();
  return prices[service];
}
