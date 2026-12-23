/**
 * Template: the port of a repository, declared by the domain.
 *
 * - Nothing here imports the database, the ORM or the schema. The domain
 *   speaks of invoices and money, not of rows and columns; the adapter
 *   (`subject-repository.ts`) translates in both directions.
 * - The port loads and saves one aggregate whole (an invoice with its
 *   lines). It has no `update(id, partial)`: a change is an operation of the
 *   domain, then a save of the result.
 * - Expected refusals are values (`SaveResult`), not exceptions: a duplicate
 *   number, a lost update, an unknown account. An exception means a bug or a
 *   broken database.
 * - Methods return promises, so an adapter on a server database fits the
 *   same port.
 *
 * The domain model itself (states, operations, invariants) belongs to the
 * topic methodology; this file holds only what the port needs.
 *
 * Reading: references/database/repositories.md
 */

declare const brand: unique symbol;
type Brand<Base, Name extends string> = Base & { readonly [brand]: Name };

// SUBJECT ----------------------------------------------------------------------

export type AccountId = Brand<string, "AccountId">;
export type InvoiceId = Brand<string, "InvoiceId">;
/** An amount in the smallest unit of its currency. Never a fraction. */
export type MinorUnits = Brand<number, "MinorUnits">;
/** An ISO 4217 code of three capital letters. */
export type CurrencyCode = Brand<string, "CurrencyCode">;
/** A calendar date without a time, `YYYY-MM-DD`. */
export type IsoDate = Brand<string, "IsoDate">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isAccountId = (raw: string): raw is AccountId => UUID.test(raw);
export const isInvoiceId = (raw: string): raw is InvoiceId => UUID.test(raw);
export const isMinorUnits = (value: number): value is MinorUnits =>
  Number.isSafeInteger(value) && value >= 0;
export const isCurrencyCode = (raw: string): raw is CurrencyCode => /^[A-Z]{3}$/.test(raw);
export const isIsoDate = (raw: string): raw is IsoDate => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00Z`);
  // toISOString throws for month 13, and moves February 30 to March.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(raw);
};

export const INVOICE_STATUSES = ["draft", "issued", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface Money {
  readonly amount: MinorUnits;
  readonly currency: CurrencyCode;
}

export interface InvoiceLine {
  readonly description: string;
  readonly quantity: number;
  readonly unitPrice: MinorUnits;
}

export interface Invoice {
  readonly id: InvoiceId;
  readonly accountId: AccountId;
  readonly number: string;
  readonly status: InvoiceStatus;
  readonly total: Money;
  readonly dueOn: IsoDate;
  /** In order; the position of a line is its index. */
  readonly lines: readonly InvoiceLine[];
  /** The version this copy was loaded at. A save of an older copy is refused. */
  readonly version: number;
}

/** What `add` needs: the identity and the version are made by the adapter. */
export type NewInvoice = Omit<Invoice, "id" | "version">;

/** A summary for lists: no lines. */
export type InvoiceSummary = Omit<Invoice, "lines">;

/** The position after the last item of a page; opaque to callers. */
export type Cursor = Brand<string, "Cursor">;
/** The shape only; the repository refuses a cursor it did not make. */
export const isCursor = (raw: string): raw is Cursor => /^[A-Za-z0-9_-]{1,200}$/.test(raw);

export interface Page<T> {
  readonly items: readonly T[];
  /** Undefined on the last page. */
  readonly next: Cursor | undefined;
}

export type SaveRefusal = "duplicate-number" | "stale-version" | "unknown-account" | "not-found";

export type SaveResult =
  | { readonly ok: true; readonly invoice: Invoice }
  | { readonly ok: false; readonly refusal: SaveRefusal };

export interface InvoiceRepository {
  /** The invoice of this account; that of another account is not found. */
  readonly get: (accountId: AccountId, id: InvoiceId) => Promise<Invoice | undefined>;
  readonly add: (invoice: NewInvoice) => Promise<SaveResult>;
  /** Saves a changed invoice whole; refused with stale-version when another save came first. */
  readonly save: (invoice: Invoice) => Promise<SaveResult>;
  /** Newest first. `after` is the `next` of the previous page. */
  readonly listByAccount: (
    accountId: AccountId,
    page: { readonly limit: number; readonly after?: Cursor },
  ) => Promise<Page<InvoiceSummary>>;
}
