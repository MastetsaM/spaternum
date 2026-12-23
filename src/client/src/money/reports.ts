// Display rules for Money's Budgets and Totals views and the client page's box (money/03-reports_spec.md). Pure, no
// I/O. Every money value is integer EUR cents; nothing here uses floats for money (string and integer maths only).

import type { MoneyCategory } from "../sync/db";
import type { Book, BookTotals, Budget, PartyTotals } from "./types";

/* ---- Euros ---- */

/** The digits of a whole number of cents, or null for anything that isn't one (a float, NaN, "1.5", too big). */
function centsText(cents: number | string): string | null {
  if (typeof cents === "number") return Number.isSafeInteger(cents) ? String(cents) : null;
  const text = cents.trim();
  return /^-?\d+$/.test(text) ? text : null;
}

/**
 * 123450 → "€1,234.50" (display only); a negative amount → "-€40.00". `whole` drops ".00" ("€120" instead of
 * "€120.00"), for the short budget lines. Accepts a number or a string of digits; anything else → "—".
 */
export function formatEur(cents: number | string, { whole = false } = {}): string {
  const text = centsText(cents);
  if (text === null) return "—";
  const negative = text.startsWith("-");
  const digits = (negative ? text.slice(1) : text).replace(/^0+/, "").padStart(3, "0");
  const euros = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = digits.slice(-2);
  const sign = negative && /[1-9]/.test(digits) ? "-" : "";
  return `${sign}€${euros}${whole && rest === "00" ? "" : `.${rest}`}`;
}

/** Largest amount the server takes (money/00-contract_spec.md): 10 billion euros, in cents. */
export const MAX_CENTS = 1_000_000_000_000;

/**
 * Typed euros → integer cents, or null when it isn't an amount: "300", "12.5", "12,50", "€ 40" are fine; at most two
 * decimals, no thousands separators, more than 0 and at most MAX_CENTS. String rules only, never parseFloat.
 * (Local helper until 02's parseAmount is merged; see the sub-spec, Budgets view.)
 */
export function parseEuros(text: string): number | null {
  const match = /^€?\s*(\d+)(?:[.,](\d{1,2}))?\s*€?$/.exec(text.trim());
  if (!match) return null;
  const euros = match[1].replace(/^0+(?=\d)/, "");
  if (euros.length > 11) return null; // over 10 billion: refused below anyway; this keeps the maths exact
  const cents = Number(euros) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 && cents <= MAX_CENTS ? cents : null;
}

/** Cents back into an editable amount: 30000 → "300", 1250 → "12.50" (string maths; what parseEuros reads). */
export function centsInput(cents: number): string {
  const text = centsText(cents);
  if (text === null || text.startsWith("-")) return "";
  const digits = text.padStart(3, "0");
  const rest = digits.slice(-2);
  return `${digits.slice(0, -2)}${rest === "00" ? "" : `.${rest}`}`;
}

/* ---- Budgets ---- */

export type BudgetLevel = "ok" | "near" | "over";

/** Near from 80 %, over above 100 %. `percent` is floored; integer maths only. A limit of 0 or less counts as over once anything is used. */
export function budgetState(limitCents: number, usedCents: number): { percent: number; state: BudgetLevel } {
  if (limitCents <= 0) return usedCents > 0 ? { percent: 100, state: "over" } : { percent: 0, state: "ok" };
  const scaled = Math.max(0, usedCents) * 100;
  const percent = (scaled - (scaled % limitCents)) / limitCents;
  const state = usedCents > limitCents ? "over" : percent >= 80 ? "near" : "ok";
  return { percent, state };
}

export type BudgetRow = {
  categoryId: string;
  label: string; // "Food", or "Food (archived)"
  hidden: boolean;
  limitCents: number;
  usedCents: number;
  waiting: number;
  percent: number;
  state: BudgetLevel;
  /** "€120 of €300" */
  text: string;
  /** "€40 over" or "€180 left" */
  rest: string;
};

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/**
 * The Budgets view's rows: each category with a limit, by name, archived ones last with "(archived)". The name and
 * hidden flag come from the local categories when known (a rename may be newer than the server's answer).
 */
export function budgetRows(budgets: Budget[], categories: MoneyCategory[]): BudgetRow[] {
  const local = new Map(categories.map((c) => [c.id, c]));
  return budgets
    .filter((b): b is Budget & { limit_cents: number } => b.limit_cents !== null)
    .map((b) => {
      const name = local.get(b.category_id)?.name ?? b.name;
      const hidden = local.get(b.category_id)?.hidden ?? b.hidden;
      const { percent, state } = budgetState(b.limit_cents, b.used_cents);
      const over = b.used_cents - b.limit_cents;
      return {
        categoryId: b.category_id,
        label: hidden ? `${name} (archived)` : name,
        hidden,
        limitCents: b.limit_cents,
        usedCents: b.used_cents,
        waiting: b.waiting,
        percent,
        state,
        text: `${formatEur(b.used_cents, { whole: true })} of ${formatEur(b.limit_cents, { whole: true })}`,
        rest: over > 0 ? `${formatEur(over, { whole: true })} over` : `${formatEur(-over, { whole: true })} left`,
      };
    })
    .sort((a, b) => Number(a.hidden) - Number(b.hidden) || byName(a.label, b.label));
}

/** The book's active categories that have no limit yet, by name: the choices of the "Set a budget" row. */
export function categoriesWithoutBudget(categories: MoneyCategory[], budgets: Budget[], book: Book): MoneyCategory[] {
  const limited = new Set(budgets.filter((b) => b.limit_cents !== null).map((b) => b.category_id));
  return categories.filter((c) => c.book === book && !c.hidden && !limited.has(c.id)).sort((a, b) => byName(a.name, b.name));
}

/** The bar's filled width, 0–100. */
export function barWidth(percent: number): number {
  return Math.min(100, Math.max(0, percent));
}

/* ---- Totals ---- */

export type TotalsRow = {
  id: string | null;
  label: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  href: string | null; // the client's or project's page
};

export type TotalsView = {
  book: Book;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  transferInCents: number;
  transferOutCents: number;
  waiting: number;
  byCategory: TotalsRow[];
  byClient: TotalsRow[];
  byProject: TotalsRow[];
};

/** Names known on this device, by id. Clients and projects: "Acme (archived)" for archived ones (from getClient). */
export type TotalsNames = {
  categories: Record<string, string>;
  clients: Record<string, string>;
  projects: Record<string, string>;
};

/** Named rows by name; the fallbacks ("No category", "Unknown …") after them. */
function rows(
  list: { id: string | null; income_cents: number; expense_cents: number }[],
  names: Record<string, string>,
  missing: string,
  unknown: string,
  href: (id: string) => string | null,
): TotalsRow[] {
  return list
    .map((r) => {
      const known = r.id !== null && Object.prototype.hasOwnProperty.call(names, r.id);
      return {
        row: {
          id: r.id,
          label: r.id === null ? missing : known ? names[r.id] : unknown,
          incomeCents: r.income_cents,
          expenseCents: r.expense_cents,
          netCents: r.income_cents - r.expense_cents,
          href: r.id === null ? null : href(r.id),
        },
        known,
      };
    })
    .sort((a, b) => Number(b.known) - Number(a.known) || byName(a.row.label, b.row.label))
    .map((r) => r.row);
}

/** One book's totals with names: net = income − expense; transfers stay on their own line. */
export function totalsRows(book: BookTotals, names: TotalsNames): TotalsView {
  return {
    book: book.book,
    incomeCents: book.income_cents,
    expenseCents: book.expense_cents,
    netCents: book.income_cents - book.expense_cents,
    transferInCents: book.transfer_in_cents,
    transferOutCents: book.transfer_out_cents,
    waiting: book.waiting,
    byCategory: rows(
      book.by_category.map((r) => ({ ...r, id: r.category_id })),
      names.categories,
      "No category",
      "Unknown category",
      () => null,
    ),
    byClient: rows(
      book.by_client.map((r) => ({ ...r, id: r.client_id })),
      names.clients,
      "No client",
      "Unknown client",
      (id) => `/clients/${encodeURIComponent(id)}`,
    ),
    byProject: rows(
      book.by_project.map((r) => ({ ...r, id: r.project_id })),
      names.projects,
      "No project",
      "Unknown project",
      (id) => `/projects/${encodeURIComponent(id)}`,
    ),
  };
}

/** Category names for the totals: every category of this device, archived ones marked. */
export function categoryNames(categories: MoneyCategory[]): Record<string, string> {
  return Object.fromEntries(categories.map((c) => [c.id, c.hidden ? `${c.name} (archived)` : c.name]));
}

/** The client and project ids the totals name, each once, for fetching names the active lists miss. */
export function partyIds(books: BookTotals[]): { clients: string[]; projects: string[] } {
  return {
    clients: [...new Set(books.flatMap((b) => b.by_client.map((r) => r.client_id)))],
    projects: [...new Set(books.flatMap((b) => b.by_project.map((r) => r.project_id)))],
  };
}

/** The client page's box: only books with something (an amount or an entry waiting for a rate). */
export function partyBooks(totals: PartyTotals): { book: Book; incomeCents: number; expenseCents: number; netCents: number; waiting: number }[] {
  return totals.books
    .filter((b) => b.income_cents !== 0 || b.expense_cents !== 0 || b.waiting > 0)
    .map((b) => ({
      book: b.book,
      incomeCents: b.income_cents,
      expenseCents: b.expense_cents,
      netCents: b.income_cents - b.expense_cents,
      waiting: b.waiting,
    }));
}

/* ---- Ranges ---- */

export const RANGES = [
  ["month", "This month"],
  ["year", "This year"],
  ["all", "All time"],
] as const;
export type RangeChoice = (typeof RANGES)[number][0];

/** Days in a month, for "YYYY-MM"; integer maths. */
function daysIn(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * The dates for a range: "month" = the month given ("YYYY-MM", the one in the address), "year" = that month's year,
 * "all" = no limits. Dates are "YYYY-MM-DD", both inclusive.
 */
export function rangeFor(choice: RangeChoice, month: string): { from: string | null; to: string | null } {
  if (choice === "all") return { from: null, to: null };
  const [year, m] = month.split("-");
  if (choice === "year") return { from: `${year}-01-01`, to: `${year}-12-31` };
  return { from: `${month}-01`, to: `${month}-${String(daysIn(Number(year), Number(m))).padStart(2, "0")}` };
}

/** Whether a range choice from the address or storage is one we know. */
export function isRangeChoice(value: unknown): value is RangeChoice {
  return RANGES.some(([choice]) => choice === value);
}

/* ---- Notes and errors ---- */

/** "", "1 entry waiting for a rate is not counted", "N entries waiting for a rate are not counted". */
export function waitingNote(n: number): string {
  if (n <= 0) return "";
  return n === 1 ? "1 entry waiting for a rate is not counted" : `${n} entries waiting for a rate are not counted`;
}

/** "ECB rates: last day 2026-12-22", "ECB rates unavailable: <error>", or "" while nothing was fetched yet. */
export function rateStatusText(status: { latest_day: string | null; last_error: string | null }): string {
  if (status.last_error) return `ECB rates unavailable: ${status.last_error}`;
  return status.latest_day ? `ECB rates: last day ${status.latest_day}` : "";
}

/**
 * What a failed server call shows: offline → the "needs the server" text given; 4xx/5xx → the server's message
 * (FastAPI's `detail`, a 422's first message) or "Server error N". A 401 opens the settings by itself (api/client.ts).
 */
export function moneyError(e: unknown, offline: string): string {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status !== "number") return String(e);
  if (status === 0) return offline;
  const message = (e as { message?: unknown }).message;
  try {
    const detail = JSON.parse(String(message)).detail;
    if (typeof detail === "string" && detail) return detail;
    if (Array.isArray(detail) && typeof detail[0]?.msg === "string") return detail[0].msg;
  } catch {
    // not JSON: fall through
  }
  return status === 401 ? "Token rejected" : `Server error ${status}`;
}
