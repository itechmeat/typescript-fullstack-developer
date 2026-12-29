import { payable, type Cart } from "./cart.ts";
import { shippingFee } from "./shipping.ts";

/** What the cart page shows. */
export function quote(cart: Cart): { goods: number; shipping: number; total: number } {
  const goods = payable(cart);
  const shipping = shippingFee(goods);
  return { goods, shipping, total: goods + shipping };
}
