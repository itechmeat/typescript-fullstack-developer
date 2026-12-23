const paid = new Map<string, Date>();

export function markPaid(orderId: string, at: Date): void {
  paid.set(orderId, at);
}

export const isPaid = (orderId: string): boolean => paid.has(orderId);
