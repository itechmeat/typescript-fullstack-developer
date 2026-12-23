const balances = new Map<string, number>();

export function bookPayment(orderId: string, cents: number): void {
  balances.set(orderId, (balances.get(orderId) ?? 0) + cents);
}

export function bookRefund(orderId: string, cents: number): void {
  balances.set(orderId, (balances.get(orderId) ?? 0) - cents);
}

export const balanceOf = (orderId: string): number => balances.get(orderId) ?? 0;
