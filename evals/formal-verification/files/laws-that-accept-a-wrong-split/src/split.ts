/** The shares in cents, in the order of the people. */
export function split(bill: number, people: number): number[] {
  const share = Math.floor(bill / people);
  const extra = bill - share * people;
  return Array.from({ length: people }, (_, index) => share + (index < extra ? 1 : 0));
}
