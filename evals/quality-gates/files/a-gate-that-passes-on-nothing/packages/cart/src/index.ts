import { priceOf } from "../../pricing/src/price.ts";

export const total = (skus: readonly string[]): number =>
  skus.reduce((sum, sku) => sum + priceOf(sku), 0);
