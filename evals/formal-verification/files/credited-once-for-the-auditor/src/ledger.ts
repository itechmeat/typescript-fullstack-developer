export interface Credit {
  readonly paymentId: string;
  readonly account: string;
  readonly cents: number;
}

export interface Ledger {
  /** Stores the credit unless this payment has one. Says whether it was stored. */
  add(credit: Credit): Promise<boolean>;
  balance(account: string): Promise<number>;
}
