export interface Line {
  readonly sku: string;
  readonly cents: number;
  readonly quantity: number;
}

export interface Cart {
  readonly lines: readonly Line[];
  /** Cents taken off by coupons. Never more than the lines cost. */
  readonly coupon: number;
}

export function linesTotal(cart: Cart): number {
  return cart.lines.reduce((sum, line) => sum + line.cents * line.quantity, 0);
}

export function payable(cart: Cart): number {
  return linesTotal(cart) - cart.coupon;
}
