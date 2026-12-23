import { products } from "../../catalog/src/products.ts";

export const priceOf = (sku: string): number => products.get(sku) ?? 0;
