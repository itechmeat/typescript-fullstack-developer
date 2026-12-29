/** Shipping in cents for goods of `goods` cents. */
export function shippingFee(goods: number): number {
  return goods >= 5000 ? 0 : 499;
}
