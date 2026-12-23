export interface Price {
  readonly cents: number;
  readonly currency: "EUR" | "USD";
}

export function formatPrice(price: Price): string {
  return `${(price.cents / 100).toFixed(2)} ${price.currency}`;
}
