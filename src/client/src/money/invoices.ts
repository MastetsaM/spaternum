// Invoices: the pure rules behind the list, the form and the year's part of Totals (money/13-invoices_spec.md).
// No React, no I/O. "Paid", "overdue" and "sent" are never stored: they follow from the dates and today on the device.

import { ApiError } from "../api/client";
import { centsToText, isCurrency, isDay, parseAmount, shortDay, storableText, today } from "./entries";
import { moneyError } from "./reports";
import type { Book, CsvFile, Invoice, InvoiceChange, NewInvoice } from "./types";

// ---- The list ----

export type InvoiceStatus = "paid" | "overdue" | "sent";

/** `today` is "YYYY-MM-DD" on the device. On the due day itself the invoice isn't overdue yet. */
export function invoiceStatus(invoice: Pick<Invoice, "paid_on" | "due_on">, today: string): InvoiceStatus {
  if (invoice.paid_on) return "paid";
  return invoice.due_on < today ? "overdue" : "sent";
}

/** "Paid 20 Dec", "Overdue · due 5 Dec" or "Due 5 Jan". */
export function statusText(invoice: Pick<Invoice, "paid_on" | "due_on">, today: string): string {
  if (invoice.paid_on) return `Paid ${shortDay(invoice.paid_on)}`;
  const due = shortDay(invoice.due_on);
  return invoiceStatus(invoice, today) === "overdue" ? `Overdue · due ${due}` : `Due ${due}`;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Unpaid ones of every year, by due date (overdue first), so an old one never disappears because another month is
 * shown; paid ones dated in `year`, newest first.
 */
export function invoiceGroups<T extends Invoice>(invoices: T[], year: number, today: string): { unpaid: T[]; paid: T[] } {
  const isPaid = (i: T) => invoiceStatus(i, today) === "paid";
  return {
    unpaid: invoices.filter((i) => !isPaid(i)).sort((a, b) => cmp(a.due_on, b.due_on) || cmp(a.number, b.number)),
    paid: invoices
      .filter((i) => isPaid(i) && Number(i.occurred_on.slice(0, 4)) === year)
      .sort((a, b) => cmp(b.occurred_on, a.occurred_on) || cmp(b.number, a.number)),
  };
}

// ---- Dates ----

/** "2026-12-20" → "20 Dec 2026". */
export function longDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** addDays("2026-12-25", 30) === "2027-01-24"; counted in UTC, so a clock change never moves the day. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ---- The form ----

/** What the form edits: the amount stays text until it's saved, so nothing typed is lost to parsing. */
export type InvoiceForm = {
  number: string;
  client_id: string; // "" = none picked yet
  amount: string;
  currency: string;
  occurred_on: string;
  due_on: string;
  book: Book;
};

export type InvoiceErrors = Partial<Record<keyof InvoiceForm, string>>;

export const DUE_DAYS = 30;
const MAX_NUMBER = 80;

/** A new invoice in the book shown, dated today and due 30 days later. */
export function newInvoice(book: Book, now: Date): InvoiceForm {
  const day = today(now);
  return { number: "", client_id: "", amount: "", currency: "EUR", occurred_on: day, due_on: addDays(day, DUE_DAYS), book };
}

/** A new date. The due date follows it (`dueFollows`) until it was changed by hand. */
export function changeDate(form: InvoiceForm, day: string, dueFollows: boolean): InvoiceForm {
  return { ...form, occurred_on: day, due_on: dueFollows && isDay(day) ? addDays(day, DUE_DAYS) : form.due_on };
}

export function formFromInvoice(invoice: Invoice): InvoiceForm {
  return {
    number: invoice.number,
    client_id: invoice.client_id,
    amount: centsToText(invoice.amount_cents),
    currency: invoice.currency,
    occurred_on: invoice.occurred_on,
    due_on: invoice.due_on,
    book: invoice.book,
  };
}

/** Every problem, by field. */
export function validateInvoice(form: InvoiceForm): InvoiceErrors {
  const errors: InvoiceErrors = {};
  const number = form.number.trim();
  if (!number) errors.number = "Type the invoice's number";
  else if ([...number].length > MAX_NUMBER) errors.number = `At most ${MAX_NUMBER} characters`;
  else if (!storableText(number)) errors.number = "The number has a character that can't be saved";
  if (!form.client_id) errors.client_id = "Pick a client";
  const amount = parseAmount(form.amount);
  if ("error" in amount) errors.amount = amount.error;
  if (!isCurrency(form.currency)) errors.currency = "Three letters, e.g. USD";
  if (!isDay(form.occurred_on)) errors.occurred_on = "Pick a real date";
  if (!isDay(form.due_on)) errors.due_on = "Pick a real date";
  else if (!errors.occurred_on && form.due_on < form.occurred_on) errors.due_on = "Due before the invoice's date";
  return errors;
}

/** What the server gets, from a valid form. */
export function toInvoice(form: InvoiceForm): NewInvoice {
  const { amount: text, ...rest } = form;
  const amount = parseAmount(text);
  if ("error" in amount) throw new Error(`Not saved: ${amount.error}`);
  return { ...rest, number: form.number.trim(), amount_cents: amount.cents };
}

/** Only what differs from the saved invoice, from a valid form: "1200" for a saved 1200.00 is no change. */
export function changedFields(form: InvoiceForm, saved: Invoice): InvoiceChange {
  return Object.fromEntries(
    Object.entries(toInvoice(form)).filter(([field, value]) => value !== saved[field as keyof NewInvoice]),
  );
}

/** True when the form differs from what it started with (unsaved changes). */
export function invoiceFormChanged(a: InvoiceForm, b: InvoiceForm): boolean {
  return (Object.keys(a) as (keyof InvoiceForm)[]).some((k) => a[k] !== b[k]);
}

/** After an answer: the saved invoice's fields, but anything typed since the call was `sent` stays. */
export function afterAnswer(form: InvoiceForm, sent: InvoiceForm, saved: Invoice): InvoiceForm {
  const typed = (Object.keys(form) as (keyof InvoiceForm)[]).filter((k) => form[k] !== sent[k]);
  return { ...formFromInvoice(saved), ...Object.fromEntries(typed.map((k) => [k, form[k]])) };
}

/** The invoice has an income entry, and something the entry was made from is being changed: the entry stays as it is. */
export function entryStaysBehind(form: InvoiceForm, saved: Invoice): boolean {
  if (!saved.entry_id) return false;
  const before = formFromInvoice(saved);
  return (["amount", "currency", "book", "client_id"] as const).some((k) => form[k] !== before[k]);
}

// ---- Errors ----

/** What a failed call shows (moneyError). An answer cut off halfway isn't an ApiError: it counts as not reachable. */
export function callError(e: unknown, offline: string): string {
  return moneyError(e instanceof ApiError ? e : new ApiError(0, "answer cut off"), offline);
}

// ---- The PDF ----

/** The server's limit. */
export const MAX_PDF = 20 * 1024 * 1024;

/**
 * Why a picked file can't be sent, or null. Checked before sending: a server that refuses during the upload often
 * shows up as a dropped connection.
 */
export function pdfProblem(file: Pick<File, "name" | "type" | "size">): string | null {
  // Android's picker may give a name without its ending, and some systems give no type: one of them is enough
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return "This isn't a PDF";
  if (file.size === 0) return "This file is empty";
  if (file.size > MAX_PDF) return "Too big: at most 20 MB";
  return null;
}

// ---- The year ----

/** "", "1 invoice waiting for a rate is not counted", "N invoices waiting for a rate are not counted". */
export function invoicesWaitingNote(n: number): string {
  if (n <= 0) return "";
  return n === 1 ? "1 invoice waiting for a rate is not counted" : `${n} invoices waiting for a rate are not counted`;
}

/** "spaternum-business-2026-entries.csv" */
export function csvName(file: CsvFile, book: Book, year: number): string {
  return `spaternum-${book}-${year}-${file}.csv`;
}
