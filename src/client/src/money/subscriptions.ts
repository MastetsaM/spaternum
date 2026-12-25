// Subscriptions: the pure rules behind the list, the form and the calendar's layer (money/12-subscriptions_spec.md).
// Renewals are computed from renews_on, never stored. Days are "YYYY-MM-DD", with no time or time zone.

import { Temporal } from "temporal-polyfill";
import type { LayerItem } from "../calendar/layers";
import type { MoneySubscription } from "../sync/db";
import { centsToText, formatCents, isCurrency, isDay, parseAmount, storableText, today } from "./entries";
import { BOOK_LABELS, type Book } from "./types";
import { viewPath } from "./view";

// ---- Renewals ----

type Renewing = Pick<MoneySubscription, "renews_on" | "period_months">;

/**
 * The first renewal on or after `from`, and its number n. Renewal n is renews_on + n × period_months, always counted
 * from renews_on, so the 31st gives 28 Feb and then 31 Mar again. n comes from the month difference, not a loop.
 */
function firstRenewal(sub: Renewing, from: Temporal.PlainDate) {
  const start = Temporal.PlainDate.from(sub.renews_on);
  const renewal = (n: number) => start.add({ months: n * sub.period_months }, { overflow: "constrain" });
  const months = (from.year - start.year) * 12 + from.month - start.month;
  let n = Math.max(0, Math.floor(months / sub.period_months));
  if (Temporal.PlainDate.compare(renewal(n), from) < 0) n += 1; // earlier in the same month, or in one before
  return { n, renewal };
}

/** Whether its renewals can be computed. The server refuses anything else, but a row edited in Postgres still syncs
 * here, and must not take down the calendar or the list: it's left out of both. */
const canRenew = (sub: Renewing) =>
  Number.isInteger(sub.period_months) && sub.period_months > 0 && isDay(sub.renews_on);

/** Every renewal day from `from` to `to`, both included. */
export function renewalsBetween(sub: Renewing, from: string, to: string): string[] {
  const last = Temporal.PlainDate.from(to);
  const { n: first, renewal } = firstRenewal(sub, Temporal.PlainDate.from(from));
  const days: string[] = [];
  for (let n = first; ; n++) {
    const day = renewal(n);
    if (Temporal.PlainDate.compare(day, last) > 0) return days;
    days.push(day.toString());
  }
}

/** The next renewal; one today counts. */
export function nextRenewal(sub: Renewing, day: string): string {
  const { n, renewal } = firstRenewal(sub, Temporal.PlainDate.from(day));
  return renewal(n).toString();
}

/** The subscriptions of both books that renew from `from` to `to`, for the calendar. */
export function renewalItems(subs: MoneySubscription[], from: string, to: string): LayerItem[] {
  return subs.filter(canRenew).flatMap((sub) =>
    renewalsBetween(sub, from, to).map((day) => ({
      key: `subscriptions:${sub.id}:${day}`,
      layer: "subscriptions" as const,
      day,
      title: `${sub.name} · ${formatCents(sub.amount_cents, sub.currency)}`,
      meta: `Renewal · ${BOOK_LABELS[sub.book]}`,
      href: viewPath({ view: "subscription", id: sub.id, book: sub.book, month: day.slice(0, 7) }),
    })),
  );
}

// ---- The list ----

/** "every month", "every 3 months", "every year", "every 2 years". */
export function periodLabel(months: number): string {
  const [count, unit] = months % 12 === 0 ? [months / 12, "year"] : [months, "month"];
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`;
}

export type SubscriptionRow = { sub: MoneySubscription; next: string };

/** The book's subscriptions with their next renewal: the soonest first, then by name. */
export function subscriptionRows(subs: MoneySubscription[], book: Book, day: string): SubscriptionRow[] {
  return subs
    .filter((sub) => sub.book === book && canRenew(sub))
    .map((sub) => ({ sub, next: nextRenewal(sub, day) }))
    .sort((a, b) => a.next.localeCompare(b.next) || a.sub.name.localeCompare(b.sub.name));
}

// ---- The form ----

/** The server's limit (money/tables.py, Subscription.name). */
export const MAX_NAME = 80;

/** What the form offers under "Repeats", in months. */
export const PERIODS = [1, 3, 6, 12, 24];

/** The form's list; another stored value (e.g. 18 months, synced from elsewhere) is added so it's shown and kept. */
export function periodChoices(stored: number): number[] {
  return PERIODS.includes(stored) ? PERIODS : [...PERIODS, stored].sort((a, b) => a - b);
}

/** What the form edits: the amount stays text until it's saved, so nothing typed is lost to parsing. */
export type SubscriptionForm = {
  id: string;
  name: string;
  amount: string;
  currency: string;
  period_months: number;
  renews_on: string;
  book: Book;
};

export type SubscriptionField = "name" | "amount" | "currency" | "renews_on";
export type SubscriptionErrors = Partial<Record<SubscriptionField, string>>;

/** A new monthly subscription in EUR that renews today, in the book shown. */
export function newSubscription(book: Book, now: Date, id: string): SubscriptionForm {
  return { id, name: "", amount: "", currency: "EUR", period_months: 1, renews_on: today(now), book };
}

/** An existing subscription, opened in the form. */
export function formFromSubscription(sub: MoneySubscription): SubscriptionForm {
  const { id, name, currency, period_months, renews_on, book } = sub;
  return { id, name, amount: centsToText(sub.amount_cents), currency, period_months, renews_on, book };
}

/** Trimmed as the server does it: U+0085 (next line) counts as a space there, but not for trim(). */
const cleanName = (name: string) => name.replace(/^[\s\u0085]+|[\s\u0085]+$/g, "");

/** Every problem, by field. Nothing invalid is ever written (a bad document would block the sync queue with a 422). */
export function validateSubscription(form: SubscriptionForm): SubscriptionErrors {
  const errors: SubscriptionErrors = {};
  const name = cleanName(form.name);
  if (!name) errors.name = "Type a name";
  else if ([...name].length > MAX_NAME) errors.name = `At most ${MAX_NAME} characters`; // an emoji counts as one, as on the server
  else if (!storableText(name)) errors.name = "The name has a character that can't be saved (remove what was pasted)";
  const amount = parseAmount(form.amount);
  if ("error" in amount) errors.amount = amount.error;
  if (!isCurrency(form.currency)) errors.currency = "Three letters, e.g. USD";
  if (!isDay(form.renews_on)) errors.renews_on = "Pick a real date";
  return errors;
}

/** The document to write, from a valid form. */
export function toSubscription(form: SubscriptionForm, existing: MoneySubscription | null, nowIso: string): MoneySubscription {
  const problem = Object.values(validateSubscription(form))[0];
  const amount = parseAmount(form.amount);
  if (problem || "error" in amount) throw new Error(`Not saved: ${problem}`);
  return {
    id: form.id,
    created_at: existing?.created_at ?? nowIso,
    updated_at: nowIso,
    book: form.book,
    name: cleanName(form.name),
    amount_cents: amount.cents,
    currency: form.currency,
    period_months: form.period_months,
    renews_on: form.renews_on,
  };
}

/** True when the form differs from what was opened (unsaved changes). */
export function subscriptionChanged(a: SubscriptionForm, b: SubscriptionForm): boolean {
  return (Object.keys(a) as (keyof SubscriptionForm)[]).some((k) => a[k] !== b[k]);
}
