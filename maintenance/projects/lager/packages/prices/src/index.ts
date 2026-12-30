/** The price with tax, in whole cents. */
export function withTax(cents: number, percent: number): number {
  return Math.round((cents * (100 + percent)) / 100);
}
