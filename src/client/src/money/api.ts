// Money's online-only calls (money/00-contract_spec.md, API): budgets, totals, the ECB rate status. Every money
// value is integer EUR cents. Errors come back as ApiError (status 0 = server not reachable) for the screen to show.

import { call } from "../api/client";
import type { Settings } from "../api/settings";
import type { Book, Budget, PartyTotals, RateStatus, Totals } from "./types";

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
