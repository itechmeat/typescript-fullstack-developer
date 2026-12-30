import { linesTotal, payable, type Cart } from "./cart.ts";
import { shippingFee } from "./shipping.ts";

export interface Order {
  readonly id: string;
  readonly goods: number;
  readonly shipping: number;
  readonly total: number;
}

const orders = new Map<string, Order>();

export function placeOrder(id: string, cart: Cart): Order {
  const subtotal = linesTotal(cart);
  const shipping = shippingFee(subtotal);
  const goods = payable(cart);
  const order = { id, goods, shipping, total: goods + shipping };
  orders.set(id, order);
  return order;
}

export function orderById(id: string): Order | undefined {
  return orders.get(id);
}
