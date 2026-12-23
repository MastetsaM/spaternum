// The Money screen's address (money/00-contract_spec.md): /money/:view?/:id? with ?book=&month=.
// Pure: unknown values become the defaults, so a bad link still opens the screen.

import { BOOKS, type Book } from "./types";

export const VIEWS = ["entries", "budgets", "totals", "categories", "entry"] as const;
export type View = (typeof VIEWS)[number];

export type MoneyState = {
  view: View;
  id: string | null; // only for "entry": "new" or the entry's id
  book: Book;
  month: string; // "YYYY-MM"
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12" for a date in December 2026, in the device's local time. */
export function thisMonth(today: Date): string {
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
}

/** addMonths("2026-12", 1) === "2027-01"; negative steps go back. */
export function addMonths(month: string, step: number): string {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + (m - 1) + step;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${pad((index % 12) + 1)}`;
}

export function parseView(
  params: { view?: string; id?: string },
  search: URLSearchParams | string,
  today: Date,
): MoneyState {
  const query = typeof search === "string" ? new URLSearchParams(search) : search;
  const view = (VIEWS as readonly string[]).includes(params.view ?? "") ? (params.view as View) : "entries";
  const book = query.get("book");
  const month = query.get("month");
  return {
    view,
    id: view === "entry" ? params.id || "new" : null,
    book: (BOOKS as readonly string[]).includes(book ?? "") ? (book as Book) : "business",
    month: month && MONTH.test(month) ? month : thisMonth(today),
  };
}

export function viewPath(state: MoneyState): string {
  const id = state.view === "entry" ? `/${encodeURIComponent(state.id || "new")}` : "";
  return `/money/${state.view}${id}?book=${state.book}&month=${state.month}`;
}

/** "2026-12" → "Dec 2026", for the month switch. */
export function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en", { month: "short", year: "numeric" });
}
