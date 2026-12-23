export interface Quote {
  readonly total: number;
  readonly expiresAt: number;
}

const cache = new Map<string, Quote>();

/** A quote holds for 20 ms in this demo service, then it is asked again. */
export async function quoteFor(cartId: string, load: () => Promise<number>): Promise<Quote> {
  const known = cache.get(cartId);
  if (known !== undefined && known.expiresAt > Date.now()) return known;
  const total = await load();
  const quote = { total, expiresAt: Date.now() + 20 };
  cache.set(cartId, quote);
  return quote;
}
