// Money entries: the pure rules behind the entries list and the quick form (money/02-entries_spec.md).
// No React, no I/O. Amounts are integer cents, parsed from text with string rules, never parseFloat.

import { Temporal } from "temporal-polyfill";
import type { MoneyCategory, MoneyEntry } from "../sync/db";
import { BOOK_LABELS, type Book, type Kind } from "./types";

/** Largest amount, in cents (10 000 000 000.00), as the server's model. */
export const MAX_CENTS = 1_000_000_000_000;

// ---- Amounts ----

const SPACES = /[\s\u00a0\u202f]/g; // ordinary, no-break and narrow no-break spaces all count as a space
const GROUPED = /^\d{1,3}( \d{3})+$/; // "1 234 567"
const PLAIN = /^\d+$/;

/** "12", "12.5", "12,50", "1 234,56", "€40" → integer cents; anything ambiguous or out of range → a message. */
export function parseAmount(text: string): { cents: number } | { error: string } {
  const typed = text.trim().replace(/^€\s*|\s*€$/g, "").replace(SPACES, " "); // "€40" and "40 €" are fine too
  if (!typed) return { error: "Type an amount" };
  if (typed.startsWith("-")) return { error: "Must be more than 0" };
  if (typed.includes(".") && typed.includes(",")) return { error: "Use one decimal mark, e.g. 1234.56" };
  const marks = typed.match(/[.,]/g)?.length ?? 0;
  if (marks > 1) return { error: "Use one decimal mark, e.g. 1234.56" };
  const [whole, decimals = null] = typed.split(/[.,]/);
  if (!(PLAIN.test(whole) || GROUPED.test(whole))) return { error: "Type a number, e.g. 12.50" };
  if (decimals !== null) {
    if (!PLAIN.test(decimals)) return { error: "Type a number, e.g. 12.50" };
    if (decimals.length > 2) return { error: "At most 2 decimals" };
  }
  const digits = whole.replace(/ /g, "").replace(/^0+(?=\d)/, "");
  if (digits.length > 13) return { error: "At most 10 000 000 000.00" };
  const cents = Number(digits) * 100 + Number((decimals ?? "").padEnd(2, "0"));
  if (cents <= 0) return { error: "Must be more than 0" };
  if (cents > MAX_CENTS) return { error: "At most 10 000 000 000.00" };
  return { cents };
}

/** Cents back to the text the amount field shows when an entry is opened: 1234.5 → "1234.50". */
export function centsToText(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

const WHOLE = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });

/** "€12.50" for EUR, "1,234.56 USD" otherwise. For display only: whole and hundredths are formatted apart. */
export function formatCents(cents: number, currency: string): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const text = `${WHOLE.format(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, "0")}`;
  return currency === "EUR" ? `${sign}€${text}` : `${sign}${text} ${currency}`;
}

/** parseAmount's cents, or null when the text isn't an amount (the budget fields show one hint instead). */
export function amountCents(text: string): number | null {
  const parsed = parseAmount(text);
  return "cents" in parsed ? parsed.cents : null;
}

/** The digits of a whole number of cents, or null for anything that isn't one (a float, NaN, "1.5", too big). */
export function centsText(cents: number | string): string | null {
  if (typeof cents === "number") return Number.isSafeInteger(cents) ? String(cents) : null;
  const text = cents.trim();
  return /^-?\d+$/.test(text) ? text : null;
}

/**
 * The euro value: 123450 → "€1,234.50", -4000 → "-€40.00"; "—" while there is none (null) or for anything that
 * isn't whole cents (a float, NaN). Accepts a string of digits too; string maths only. `whole` drops ".00" ("€120"),
 * for the short budget lines.
 */
export function formatEur(cents: number | string | null | undefined, { whole = false } = {}): string {
  const text = cents === null || cents === undefined ? null : centsText(cents);
  if (text === null) return "—";
  const negative = text.startsWith("-");
  const digits = (negative ? text.slice(1) : text).replace(/^0+/, "").padStart(3, "0");
  const euros = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = digits.slice(-2);
  const sign = negative && /[1-9]/.test(digits) ? "-" : "";
  return `${sign}€${euros}${whole && rest === "00" ? "" : `.${rest}`}`;
}

// ---- Text ----

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * False for text the server refuses (Postgres can't store it): a NUL character or half of an emoji pair. Checked
 * before saving: a refused document would stop the device's whole sync queue.
 */
export function storableText(text: string): boolean {
  return !text.includes("\u0000") && !LONE_SURROGATE.test(text);
}

// ---- Currencies ----

/** The currencies the ECB publishes a daily reference rate for (2026), besides EUR. */
export const ECB_CURRENCIES = [
  "AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY",
  "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR",
];
const FIRST = ["EUR", "USD", "GBP", "CHF"];

/** EUR, USD, GBP, CHF, then the other ECB currencies alphabetically. "Other…" (typing a code) is the form's. */
export const CURRENCIES = [...FIRST, ...ECB_CURRENCIES.filter((c) => !FIRST.includes(c))];

/** The form's list: EUR, then the last non-EUR currency used, then the rest; a typed code not in the list is added. */
export function currencyOptions(lastForeign: string | null, current?: string): string[] {
  const list = [...CURRENCIES];
  for (const extra of [current, lastForeign]) if (extra && isCurrency(extra) && !list.includes(extra)) list.push(extra);
  if (!lastForeign || lastForeign === "EUR" || !list.includes(lastForeign)) return list;
  return ["EUR", lastForeign, ...list.filter((c) => c !== "EUR" && c !== lastForeign)];
}

export function isCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code);
}

// ---- Dates ----

const pad = (n: number) => String(n).padStart(2, "0");

/** Today on the device, "YYYY-MM-DD". */
export function today(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "2026-12-20" → "20 Dec 2026". */
export function longDay(day: string): string {
  return Temporal.PlainDate.from(day).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** A real calendar day "YYYY-MM-DD" (2026-02-30 is not). */
export function isDay(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate(); // day 0 of the next month = the month's last day
}

/** "2026-12" → "December 2026". */
export function longMonth(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en", { month: "long", year: "numeric" });
}

/** "2026-12-05" → "5 Dec". */
export function shortDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** The default date of a new entry: today when it's in the month shown, else the month's first day. */
export function defaultDay(month: string, now: Date): string {
  const day = today(now);
  return day.startsWith(month) ? day : `${month}-01`;
}

// ---- The list ----

/** In or out of the book: income in, expense out, a transfer out of `book` and into `to_book`. */
export function side(entry: Pick<MoneyEntry, "kind" | "book" | "to_book">, book: Book): "in" | "out" {
  if (entry.kind === "income") return "in";
  if (entry.kind === "expense") return "out";
  return entry.to_book === book && entry.book !== book ? "in" : "out";
}

/** The month's active entries of the book (a transfer shows in both books), newest day first, then newest written. */
export function entriesFor<T extends MoneyEntry & { _deleted?: boolean }>(entries: T[], book: Book, month: string): T[] {
  return entries
    .filter((e) => !e._deleted && e.occurred_on.slice(0, 7) === month && (e.book === book || e.to_book === book))
    .sort((a, b) => cmp(b.occurred_on, a.occurred_on) || cmp(b.created_at, a.created_at));
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The euro value to count: the server's, or the amount itself for a fresh EUR entry; null = waiting for a rate. */
export function eurValue(entry: Pick<MoneyEntry, "currency" | "amount_cents" | "eur_cents">): number | null {
  if (entry.eur_cents !== null && entry.eur_cents !== undefined) return entry.eur_cents;
  return entry.currency === "EUR" ? entry.amount_cents : null;
}

/** The list's footer: integer euro sums by side, and how many entries still wait for a rate. */
export function monthSums(entries: MoneyEntry[], book: Book, month: string) {
  let in_eur = 0;
  let out_eur = 0;
  let waiting = 0;
  for (const entry of entriesFor(entries, book, month)) {
    const eur = eurValue(entry);
    if (eur === null) waiting += 1;
    else if (side(entry, book) === "in") in_eur += eur;
    else out_eur += eur;
  }
  return { in_eur, out_eur, waiting };
}

/** "Food", "Food (archived)", "Transfer to Personal" / "Transfer from Business". */
export function entryTitle(entry: MoneyEntry, book: Book, categories: MoneyCategory[]): string {
  if (entry.kind === "transfer") {
    return side(entry, book) === "in"
      ? `Transfer from ${BOOK_LABELS[entry.book]}`
      : `Transfer to ${entry.to_book ? BOOK_LABELS[entry.to_book] : "?"}`;
  }
  if (!entry.category_id) return "No category";
  const category = categories.find((c) => c.id === entry.category_id);
  return category ? categoryLabel(category) : "Category (not on this device)";
}

export function categoryLabel(category: Pick<MoneyCategory, "name" | "hidden">): string {
  return category.hidden ? `${category.name} (archived)` : category.name;
}

/** The note's first non-empty line. */
export function firstLine(note: string): string {
  return note.split("\n").find((line) => line.trim())?.trim() ?? "";
}

// ---- The form ----

/** What the form edits: the amount stays text until it's saved, so nothing typed is lost to parsing. */
export type EntryForm = {
  id: string;
  amount: string;
  kind: Kind;
  category_id: string | null;
  currency: string;
  occurred_on: string;
  book: Book;
  to_book: Book | null;
  note: string;
  client_id: string | null;
  project_id: string | null;
};

export type FormField = "amount" | "kind" | "category_id" | "currency" | "occurred_on" | "to_book" | "note" | "client_id" | "project_id";
export type FormErrors = Partial<Record<FormField, string>>;

export const otherBook = (book: Book): Book => (book === "business" ? "personal" : "business");

/** A new expense in the book shown: today (or the month's first day), EUR, the last category used in that book. */
export function newEntry(
  defaults: { book: Book; month: string; category_id?: string | null; currency?: string | null },
  now: Date,
  id: string,
): EntryForm {
  return {
    id,
    amount: "",
    kind: "expense",
    category_id: defaults.category_id ?? null,
    currency: defaults.currency ?? "EUR",
    occurred_on: defaultDay(defaults.month, now),
    book: defaults.book,
    to_book: null,
    note: "",
    client_id: null,
    project_id: null,
  };
}

/** An existing entry, opened in the form. */
export function formFromEntry(entry: MoneyEntry): EntryForm {
  return {
    id: entry.id,
    amount: centsToText(entry.amount_cents),
    kind: entry.kind,
    category_id: entry.category_id ?? null,
    currency: entry.currency,
    occurred_on: entry.occurred_on,
    book: entry.book,
    to_book: entry.to_book ?? null,
    note: entry.note,
    client_id: entry.client_id ?? null,
    project_id: entry.project_id ?? null,
  };
}

/** Switching the kind: a transfer drops the category, client and project and goes to the other book; back again drops to_book. */
export function changeKind(form: EntryForm, kind: Kind, categoryFor: (book: Book) => string | null): EntryForm {
  if (kind === form.kind) return form;
  if (kind === "transfer") {
    return { ...form, kind, to_book: otherBook(form.book), category_id: null, client_id: null, project_id: null };
  }
  return { ...form, kind, to_book: null, category_id: form.kind === "transfer" ? categoryFor(form.book) : form.category_id };
}

/** Switching the book: a category belongs to one book, so it changes to the last used there; a transfer keeps two different books. */
export function changeBook(form: EntryForm, book: Book, categoryFor: (book: Book) => string | null): EntryForm {
  if (book === form.book) return form;
  if (form.kind === "transfer") return { ...form, book, to_book: otherBook(book) };
  return { ...form, book, category_id: categoryFor(book) };
}

/**
 * Every problem, by field. `keepCategoryId` = the category the entry already had: kept even when it's hidden since.
 * Nothing invalid is ever written (a bad document would block the sync queue with a 422).
 */
export function validateEntry(form: EntryForm, categories: MoneyCategory[], keepCategoryId: string | null = null): FormErrors {
  const errors: FormErrors = {};
  const amount = parseAmount(form.amount);
  if ("error" in amount) errors.amount = amount.error;
  if (!isCurrency(form.currency)) errors.currency = "Three letters, e.g. USD";
  if (!isDay(form.occurred_on)) errors.occurred_on = "Pick a real date";
  if (form.note.length > 2000) errors.note = "At most 2000 characters";
  else if (!storableText(form.note)) errors.note = "The note has a character that can't be saved (remove what was pasted)";
  if (form.kind === "transfer") {
    if (!form.to_book) errors.to_book = "Pick the book the money goes to";
    else if (form.to_book === form.book) errors.to_book = "Pick the other book";
    if (form.category_id) errors.category_id = "A transfer has no category";
    if (form.client_id) errors.client_id = "A transfer has no client";
    if (form.project_id) errors.project_id = "A transfer has no project";
  } else {
    const category = categories.find((c) => c.id === form.category_id);
    if (!form.category_id) errors.category_id = "Pick a category";
    else if (!category) errors.category_id = "This category isn't on this device";
    else if (category.book !== form.book) errors.category_id = `Pick a ${BOOK_LABELS[form.book]} category`;
    else if (category.hidden && category.id !== keepCategoryId) errors.category_id = "This category is archived";
  }
  return errors;
}

/**
 * The document to write, from a valid form. The euro value is the server's: kept when nothing it depends on
 * changed, else cleared (shown as "rate pending" until the server fills it again).
 */
export function toDocument(form: EntryForm, existing: MoneyEntry | null, nowIso: string): MoneyEntry {
  const amount = parseAmount(form.amount);
  if ("error" in amount) throw new Error(`Not saved: ${amount.error}`);
  const transfer = form.kind === "transfer";
  const doc: MoneyEntry = {
    id: form.id,
    created_at: existing?.created_at ?? nowIso,
    updated_at: nowIso,
    book: form.book,
    kind: form.kind,
    to_book: transfer ? form.to_book : null,
    occurred_on: form.occurred_on,
    amount_cents: amount.cents,
    currency: form.currency,
    category_id: transfer ? null : form.category_id,
    note: form.note,
    client_id: transfer ? null : form.client_id,
    project_id: transfer ? null : form.project_id,
    eur_rate: null,
    rate_on: null,
    eur_cents: null,
  };
  if (existing && !rateChanged(existing, form)) {
    doc.eur_rate = existing.eur_rate ?? null;
    doc.rate_on = existing.rate_on ?? null;
    doc.eur_cents = existing.eur_cents ?? null;
  }
  return doc;
}

/** True when the amount, currency or date differ from the saved entry (an unparsable amount counts as changed). */
export function rateChanged(existing: MoneyEntry, form: EntryForm): boolean {
  const amount = parseAmount(form.amount);
  return (
    !("cents" in amount) ||
    amount.cents !== existing.amount_cents ||
    form.currency !== existing.currency ||
    form.occurred_on !== existing.occurred_on
  );
}

/** "The euro value will be recalculated": the entry had a rate and something it depends on changed. */
export function showsRecalc(existing: MoneyEntry | null, form: EntryForm): boolean {
  return !!existing && existing.eur_rate !== null && existing.eur_rate !== undefined && rateChanged(existing, form);
}

/** True when the form differs from what was opened (unsaved changes). */
export function formChanged(a: EntryForm, b: EntryForm): boolean {
  return (Object.keys(a) as (keyof EntryForm)[]).some((k) => a[k] !== b[k]);
}

/** The hint for a currency the ECB doesn't publish: shown once the ECB has published days after the entry. */
export function ecbHint(
  entry: Pick<MoneyEntry, "currency" | "occurred_on" | "eur_cents">,
  latestDay: string | null | undefined,
): string | null {
  if (entry.currency === "EUR" || ECB_CURRENCIES.includes(entry.currency)) return null;
  if (entry.eur_cents !== null && entry.eur_cents !== undefined) return null;
  return latestDay && latestDay > entry.occurred_on ? "The ECB doesn't publish this currency" : null;
}

// ---- Last used (kept in localStorage `money.lastUsed` by the form) ----

export type LastUsed = { category: Partial<Record<Book, string>>; currency: string | null };

/** Reads the saved value; anything broken → nothing remembered. */
export function readLastUsed(raw: string | null): LastUsed {
  try {
    const data = raw ? JSON.parse(raw) : null;
    const category: Partial<Record<Book, string>> = {};
    for (const book of ["business", "personal"] as Book[]) {
      if (typeof data?.category?.[book] === "string") category[book] = data.category[book];
    }
    const currency = typeof data?.currency === "string" && isCurrency(data.currency) ? data.currency : null;
    return { category, currency };
  } catch {
    return { category: {}, currency: null };
  }
}

/** After a save: the entry's category for its book, and its currency when it isn't EUR. */
export function rememberUsed(last: LastUsed, entry: Pick<MoneyEntry, "book" | "category_id" | "currency">): LastUsed {
  return {
    category: entry.category_id ? { ...last.category, [entry.book]: entry.category_id } : last.category,
    currency: entry.currency !== "EUR" ? entry.currency : last.currency,
  };
}

/** The category to preselect in a book: the last used there, if it is still on the device and not archived. */
export function preselectCategory(last: LastUsed, book: Book, categories: MoneyCategory[]): string | null {
  const id = last.category[book];
  const category = categories.find((c) => c.id === id);
  return category && category.book === book && !category.hidden ? category.id : null;
}

/** The book's categories for the picker, by name: visible ones, plus the entry's own hidden one. */
export function categoryChoices(categories: MoneyCategory[], book: Book, keepId: string | null): MoneyCategory[] {
  return categories
    .filter((c) => c.book === book && (!c.hidden || c.id === keepId))
    .sort((a, b) => a.name.localeCompare(b.name));
}
