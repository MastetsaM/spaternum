// Money's online-only calls (money/00-contract_spec.md and 10-contract2_spec.md, API): budgets, totals, the ECB rate
// status, invoices with their PDFs, and the year's CSV files. Every money value is integer EUR cents, except an
// invoice's amount_cents (its own currency). Errors come back as ApiError (status 0 = server not reachable) for the screen to show.

import { ApiError, call } from "../api/client";
import type { Settings } from "../api/settings";
import { markOffline, markOnline, markTokenRejected } from "../sync/status";
import type {
  Book,
  Budget,
  CsvFile,
  Invoice,
  InvoiceChange,
  InvoiceTotals,
  NewInvoice,
  PartyTotals,
  RateStatus,
  Totals,
} from "./types";

/** Dates "YYYY-MM-DD", both optional and inclusive. */
export type DateRange = { from?: string | null; to?: string | null };

function query(params: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) q.set(key, value);
  const text = q.toString();
  return text ? `?${text}` : "";
}

export function getBudgets(settings: Settings, month: string, book: Book): Promise<Budget[]> {
  return call(settings, `/api/money/budgets${query({ month, book })}`);
}

/** A limit in EUR cents (> 0), or null to remove it; the answer is that category's budget for `month`. */
export function setBudget(
  settings: Settings,
  categoryId: string,
  limitCents: number | null,
  month?: string,
): Promise<Budget> {
  return call(settings, `/api/money/budgets/${encodeURIComponent(categoryId)}${month ? query({ month }) : ""}`, {
    method: "PUT",
    body: JSON.stringify({ limit_cents: limitCents }),
  });
}

export function getTotals(settings: Settings, { book, from, to }: DateRange & { book?: Book | null }): Promise<Totals> {
  return call(settings, `/api/money/totals${query({ book, from, to })}`);
}

export function getClientTotals(settings: Settings, id: string, range: DateRange = {}): Promise<PartyTotals> {
  return call(settings, `/api/money/totals/clients/${encodeURIComponent(id)}${query({ from: range.from, to: range.to })}`);
}

export function getProjectTotals(settings: Settings, id: string, range: DateRange = {}): Promise<PartyTotals> {
  return call(settings, `/api/money/totals/projects/${encodeURIComponent(id)}${query({ from: range.from, to: range.to })}`);
}

export function getRateStatus(settings: Settings): Promise<RateStatus> {
  return call(settings, "/api/money/rates/status");
}

// ---- Invoices ----

const invoicePath = (id: string) => `/api/money/invoices/${encodeURIComponent(id)}`;

/** The book's active invoices, newest date first. */
export function getInvoices(settings: Settings, book: Book): Promise<Invoice[]> {
  return call(settings, `/api/money/invoices${query({ book })}`);
}

export function getInvoice(settings: Settings, id: string): Promise<Invoice> {
  return call(settings, invoicePath(id));
}

export function createInvoice(settings: Settings, invoice: NewInvoice): Promise<Invoice> {
  return call(settings, "/api/money/invoices", { method: "POST", body: JSON.stringify(invoice) });
}

/** Sends only the fields given; the server changes only those. */
export function changeInvoice(settings: Settings, id: string, change: InvoiceChange): Promise<Invoice> {
  return call(settings, invoicePath(id), { method: "PATCH", body: JSON.stringify(change) });
}

export function markPaid(settings: Settings, id: string, paidOn: string): Promise<Invoice> {
  return call(settings, `${invoicePath(id)}/paid`, { method: "POST", body: JSON.stringify({ paid_on: paidOn }) });
}

export function markUnpaid(settings: Settings, id: string): Promise<Invoice> {
  return call(settings, `${invoicePath(id)}/unpaid`, { method: "POST" });
}

/** Makes the income entry of a paid invoice, in a category of the invoice's book. */
export function addInvoiceEntry(settings: Settings, id: string, categoryId: string): Promise<Invoice> {
  return call(settings, `${invoicePath(id)}/entry`, { method: "POST", body: JSON.stringify({ category_id: categoryId }) });
}

export function archiveInvoice(settings: Settings, id: string): Promise<{ status: string }> {
  return call(settings, `${invoicePath(id)}/archive`, { method: "POST" });
}

/** Attaches the PDF, or replaces it. */
export function putInvoicePdf(settings: Settings, id: string, file: Blob): Promise<Invoice> {
  return call(settings, `${invoicePath(id)}/pdf`, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": "application/pdf" },
  });
}

export function getInvoicePdf(settings: Settings, id: string): Promise<ArrayBuffer> {
  return readBytes(settings, `${invoicePath(id)}/pdf`);
}

// ---- The year ----

export function getInvoiceTotals(settings: Settings, { book, from, to }: DateRange & { book: Book }): Promise<InvoiceTotals> {
  return call(settings, `/api/money/totals/invoices${query({ book, from, to })}`);
}

export async function getCsv(settings: Settings, file: CsvFile, book: Book, year: number): Promise<Uint8Array> {
  return new Uint8Array(await readBytes(settings, `/api/money/csv${query({ file, book, year: String(year) })}`));
}

/** An answer's raw bytes. Not through call(), which parses JSON; it fails the same way. */
async function readBytes(settings: Settings, path: string): Promise<ArrayBuffer> {
  try {
    const response = await fetch(`${settings.server}${path}`, {
      headers: { Authorization: `Bearer ${settings.token}` },
      cache: "no-store", // a replaced PDF keeps its address
    });
    if (response.status === 401) {
      markTokenRejected();
      throw new ApiError(401, "token rejected");
    }
    if (!response.ok) throw new ApiError(response.status, await response.text());
    const bytes = await response.arrayBuffer();
    markOnline();
    return bytes;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    markOffline(); // not reachable, or the connection dropped halfway
    throw new ApiError(0, "server not reachable");
  }
}
