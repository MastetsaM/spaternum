import { describe, expect, it } from "vitest";
import type { MoneyCategory } from "../sync/db";
import {
  barWidth,
  budgetRows,
  budgetState,
  categoriesWithoutBudget,
  categoryNames,
  centsInput,
  isRangeChoice,
  moneyError,
  partyBooks,
  replaceBudget,
  partyIds,
  rangeFor,
  rateStatusText,
  totalsRows,
  waitingNote,
} from "./reports";
import { amountCents as parseEuros, formatEur } from "./entries";
import type { BookTotals, Budget } from "./types";

const T0 = "2026-12-01T10:00:00.000Z";
const cat = (id: string, name: string, book: "business" | "personal" = "business", hidden = false): MoneyCategory => ({
  id,
  book,
  name,
  hidden,
  created_at: T0,
  updated_at: T0,
});
const budget = (category_id: string, name: string, limit_cents: number | null, used_cents: number, extra: Partial<Budget> = {}): Budget => ({
  category_id,
  book: "business",
  name,
  hidden: false,
  month: "2026-12",
  limit_cents,
  used_cents,
  waiting: 0,
  ...extra,
});

describe("formatEur", () => {
  it("formats integer cents with thousands and two decimals", () => {
    expect(formatEur(123450)).toBe("€1,234.50");
    expect(formatEur(0)).toBe("€0.00");
    expect(formatEur(5)).toBe("€0.05");
    expect(formatEur(100)).toBe("€1.00");
    expect(formatEur(100000000000000)).toBe("€1,000,000,000,000.00");
  });
  it("shows a minus for negative amounts", () => {
    expect(formatEur(-4000)).toBe("-€40.00");
    expect(formatEur(-5)).toBe("-€0.05");
  });
  it("drops .00 for whole amounts when asked", () => {
    expect(formatEur(12000, { whole: true })).toBe("€120");
    expect(formatEur(12050, { whole: true })).toBe("€120.50");
  });
  it("takes digit strings (no floats on the way)", () => {
    expect(formatEur("123456789012345678")).toBe("€1,234,567,890,123,456.78");
    expect(formatEur("-007")).toBe("-€0.07");
    expect(formatEur("-0")).toBe("€0.00");
  });
  it("shows a dash for anything that isn't whole cents", () => {
    expect(formatEur(1.5)).toBe("—");
    expect(formatEur(NaN)).toBe("—");
    expect(formatEur("1.5")).toBe("—");
    expect(formatEur("")).toBe("—");
    expect(formatEur(2 ** 60)).toBe("—");
  });
});

describe("parseEuros", () => {
  it("reads euros and cents with . or ,", () => {
    expect(parseEuros("300")).toBe(30000);
    expect(parseEuros("12.5")).toBe(1250);
    expect(parseEuros("12,50")).toBe(1250);
    expect(parseEuros(" €40 ")).toBe(4000);
    expect(parseEuros("0.07")).toBe(7);
    expect(parseEuros("0.1")).toBe(10);
    expect(parseEuros("19.99")).toBe(1999); // 19.99 * 100 is 1998.9999… in floats
  });
  it("refuses what isn't a positive amount with at most two decimals", () => {
    for (const bad of ["", " ", "0", "0.00", "-5", "1.234", "1,234.50", "abc", "1e3", "12.", ".5", "Infinity"]) {
      expect(parseEuros(bad)).toBeNull();
    }
  });
  it("refuses more than 10 billion euros", () => {
    expect(parseEuros("10000000000")).toBe(1_000_000_000_000);
    expect(parseEuros("10000000000.01")).toBeNull();
    expect(parseEuros("99999999999999999999")).toBeNull();
  });
});

describe("centsInput", () => {
  it("turns cents back into what parseEuros reads", () => {
    expect(centsInput(30000)).toBe("300");
    expect(centsInput(1250)).toBe("12.50");
    expect(centsInput(7)).toBe("0.07");
    expect(centsInput(1999)).toBe("19.99");
    for (const c of [1, 99, 100, 123456, 1_000_000_000_000]) expect(parseEuros(centsInput(c))).toBe(c);
  });
  it("is empty for what isn't a positive whole number of cents", () => {
    expect(centsInput(-5)).toBe("");
    expect(centsInput(1.5)).toBe("");
  });
});

describe("budgetState", () => {
  it("is ok at 0 % and with nothing used", () => {
    expect(budgetState(30000, 0)).toEqual({ percent: 0, state: "ok" });
  });
  it("is ok at 79 %", () => {
    expect(budgetState(10000, 7999)).toEqual({ percent: 79, state: "ok" });
  });
  it("is near from 80 %", () => {
    expect(budgetState(10000, 8000)).toEqual({ percent: 80, state: "near" });
  });
  it("is near at exactly 100 %", () => {
    expect(budgetState(10000, 10000)).toEqual({ percent: 100, state: "near" });
  });
  it("is over above 100 %", () => {
    expect(budgetState(10000, 10100)).toEqual({ percent: 101, state: "over" });
    expect(budgetState(10000, 10001)).toEqual({ percent: 100, state: "over" }); // floored, but over by a cent
  });
  it("floors with integer maths", () => {
    expect(budgetState(3, 1)).toEqual({ percent: 33, state: "ok" });
    expect(budgetState(30000, 29999)).toEqual({ percent: 99, state: "near" });
  });
  it("treats a zero limit as over once anything is used", () => {
    expect(budgetState(0, 0)).toEqual({ percent: 0, state: "ok" });
    expect(budgetState(0, 1)).toEqual({ percent: 100, state: "over" });
  });
  it("bar width stays within 0–100", () => {
    expect(barWidth(250)).toBe(100);
    expect(barWidth(-3)).toBe(0);
    expect(barWidth(42)).toBe(42);
  });
});

describe("budgetRows", () => {
  const categories = [cat("a", "Software"), cat("b", "Travel", "business", true), cat("c", "ads")];
  const budgets = [
    budget("a", "Software", 30000, 12000),
    budget("b", "Travel", 10000, 14000, { hidden: true, waiting: 2 }),
    budget("c", "Ads", 5000, 4500),
    budget("d", "Old", null, 0),
  ];
  const rows = budgetRows(budgets, categories);

  it("lists categories with a limit by name, archived ones last", () => {
    expect(rows.map((r) => r.label)).toEqual(["ads", "Software", "Travel (archived)"]);
  });
  it("uses the local name when the server's is older", () => {
    expect(rows[0].label).toBe("ads");
  });
  it("falls back to the server's name and flag for an unknown category", () => {
    const [row] = budgetRows([budget("z", "Gone", 100, 0, { hidden: true })], []);
    expect(row.label).toBe("Gone (archived)");
  });
  it("gives the used/limit text, what's left, and how much over", () => {
    expect(rows[1]).toMatchObject({ text: "€120 of €300", rest: "€180 left", state: "ok", percent: 40 });
    expect(rows[2]).toMatchObject({ text: "€140 of €100", rest: "€40 over", state: "over", waiting: 2 });
    expect(rows[0]).toMatchObject({ rest: "€5 left", state: "near" });
  });
});

describe("categoriesWithoutBudget", () => {
  it("offers the book's active categories that have no limit, by name", () => {
    const categories = [cat("a", "Software"), cat("b", "Travel", "business", true), cat("c", "ads"), cat("d", "Food", "personal"), cat("e", "Hardware")];
    const budgets = [budget("a", "Software", 30000, 0), budget("e", "Hardware", null, 0)];
    expect(categoriesWithoutBudget(categories, budgets, "business").map((c) => c.id)).toEqual(["c", "e"]);
    expect(categoriesWithoutBudget(categories, budgets, "personal").map((c) => c.id)).toEqual(["d"]);
  });
});

describe("totalsRows", () => {
  const book: BookTotals = {
    book: "business",
    income_cents: 500000,
    expense_cents: 120050,
    transfer_in_cents: 0,
    transfer_out_cents: 100000,
    waiting: 1,
    by_category: [
      { category_id: null, income_cents: 0, expense_cents: 50 },
      { category_id: "c1", income_cents: 500000, expense_cents: 0 },
      { category_id: "c2", income_cents: 0, expense_cents: 120000 },
      { category_id: "gone", income_cents: 0, expense_cents: 0 },
    ],
    by_client: [
      { client_id: "k2", income_cents: 200000, expense_cents: 0 },
      { client_id: "k1", income_cents: 300000, expense_cents: 1000 },
    ],
    by_project: [
      { project_id: "p9", income_cents: 100, expense_cents: 300 },
      { project_id: "p1", income_cents: 300000, expense_cents: 0 },
    ],
  };
  const names = {
    categories: categoryNames([cat("c1", "Client work"), cat("c2", "Hardware", "business", true)]),
    clients: { k1: "Acme", k2: "Beta (archived)" },
    projects: { p1: "Website" },
  };
  const view = totalsRows(book, names);

  it("adds net = income − expense and keeps transfers apart", () => {
    expect(view).toMatchObject({
      incomeCents: 500000,
      expenseCents: 120050,
      netCents: 379950,
      transferInCents: 0,
      transferOutCents: 100000,
      waiting: 1,
    });
  });
  it("names categories, with “No category” and archived ones marked", () => {
    expect(view.byCategory.map((r) => r.label)).toEqual(["Client work", "Hardware (archived)", "No category", "Unknown category"]);
    expect(view.byCategory[2]).toMatchObject({ id: null, netCents: -50, href: null });
  });
  it("names clients (an archived one by name) and links to their page", () => {
    expect(view.byClient.map((r) => [r.label, r.href, r.netCents])).toEqual([
      ["Acme", "/clients/k1", 299000],
      ["Beta (archived)", "/clients/k2", 200000],
    ]);
  });
  it("shows “Unknown project” for a project it can't name, after the named ones", () => {
    expect(view.byProject.map((r) => [r.label, r.href, r.netCents])).toEqual([
      ["Website", "/projects/p1", 300000],
      ["Unknown project", "/projects/p9", -200],
    ]);
  });
  it("shows “Unknown client” for a client it can't name", () => {
    expect(totalsRows(book, { ...names, clients: {} }).byClient.map((r) => r.label)).toEqual(["Unknown client", "Unknown client"]);
  });
  it("collects the client and project ids once", () => {
    expect(partyIds([book, book])).toEqual({ clients: ["k2", "k1"], projects: ["p9", "p1"] });
  });
  it("does not treat inherited object keys as names", () => {
    const odd = { ...book, by_category: [{ category_id: "toString", income_cents: 1, expense_cents: 0 }] };
    expect(totalsRows(odd, names).byCategory[0].label).toBe("Unknown category");
  });
});

describe("partyBooks", () => {
  it("shows only books with something, with net", () => {
    const rows = partyBooks({
      id: "k1",
      from: "2026-01-01",
      to: "2026-12-31",
      books: [
        { book: "business", income_cents: 300000, expense_cents: 1000, waiting: 0 },
        { book: "personal", income_cents: 0, expense_cents: 0, waiting: 0 },
      ],
    });
    expect(rows).toEqual([{ book: "business", incomeCents: 300000, expenseCents: 1000, netCents: 299000, waiting: 0 }]);
  });
  it("keeps a book whose only entry waits for a rate", () => {
    const rows = partyBooks({ id: "k1", from: null, to: null, books: [{ book: "personal", income_cents: 0, expense_cents: 0, waiting: 1 }] });
    expect(rows.map((r) => r.book)).toEqual(["personal"]);
  });
  it("is empty when Money has nothing for the client", () => {
    const zeros = { income_cents: 0, expense_cents: 0, waiting: 0 };
    expect(partyBooks({ id: "k", from: null, to: null, books: [{ book: "business", ...zeros }, { book: "personal", ...zeros }] })).toEqual([]);
  });
});

describe("rangeFor", () => {
  it("gives the month's first and last day", () => {
    expect(rangeFor("month", "2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(rangeFor("month", "2027-01")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(rangeFor("month", "2026-04")).toEqual({ from: "2026-04-01", to: "2026-04-30" });
  });
  it("knows February in leap years", () => {
    expect(rangeFor("month", "2026-02").to).toBe("2026-02-28");
    expect(rangeFor("month", "2028-02").to).toBe("2028-02-29");
    expect(rangeFor("month", "2100-02").to).toBe("2100-02-28");
    expect(rangeFor("month", "2000-02").to).toBe("2000-02-29");
  });
  it("gives the month's year, also across a year end", () => {
    expect(rangeFor("year", "2026-12")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(rangeFor("year", "2027-01")).toEqual({ from: "2027-01-01", to: "2027-12-31" });
  });
  it("has no limits for all time", () => {
    expect(rangeFor("all", "2026-12")).toEqual({ from: null, to: null });
  });
  it("knows its choices", () => {
    expect(isRangeChoice("year")).toBe(true);
    expect(isRangeChoice("week")).toBe(false);
    expect(isRangeChoice(null)).toBe(false);
  });
});

describe("notes", () => {
  it("says how many entries wait for a rate", () => {
    expect(waitingNote(0)).toBe("");
    expect(waitingNote(1)).toBe("1 entry waiting for a rate is not counted");
    expect(waitingNote(3)).toBe("3 entries waiting for a rate are not counted");
  });
  it("tells how the ECB rates stand", () => {
    expect(rateStatusText({ latest_day: "2026-12-22", last_error: null })).toBe("ECB rates: last day 2026-12-22");
    expect(rateStatusText({ latest_day: "2026-12-22", last_error: "timeout" })).toBe("ECB rates unavailable: timeout");
    expect(rateStatusText({ latest_day: null, last_error: null })).toBe("");
  });
});

describe("moneyError", () => {
  const err = (status: number, message: string) => Object.assign(new Error(message), { status });
  it("says the server is needed when it isn't reachable", () => {
    expect(moneyError(err(0, "server not reachable"), "Budgets need the server")).toBe("Budgets need the server");
  });
  it("shows the server's message", () => {
    expect(moneyError(err(404, JSON.stringify({ detail: "no such category" })), "x")).toBe("no such category");
    expect(moneyError(err(422, JSON.stringify({ detail: [{ msg: "Input should be greater than 0" }] })), "x")).toBe(
      "Input should be greater than 0",
    );
  });
  it("falls back to the status", () => {
    expect(moneyError(err(500, "Internal Server Error"), "x")).toBe("Server error 500");
    expect(moneyError(err(503, ""), "x")).toBe("Server error 503");
  });
  it("shows anything else as text", () => {
    expect(moneyError(new TypeError("boom"), "x")).toBe("TypeError: boom");
  });
});

describe("replaceBudget", () => {
  const b = (id: string, limit: number | null) =>
    ({ category_id: id, limit_cents: limit, used_cents: 0, month: "2026-03" }) as unknown as Parameters<typeof replaceBudget>[1];
  it("adds a new budget, replaces an existing one and drops a removed one", () => {
    const list = [b("a", 100), b("b", 200)];
    expect(replaceBudget(list, b("c", 300))?.map((x) => x.category_id)).toEqual(["a", "b", "c"]);
    expect(replaceBudget(list, b("a", 150))?.find((x) => x.category_id === "a")?.limit_cents).toBe(150);
    expect(replaceBudget(list, b("b", null))?.map((x) => x.category_id)).toEqual(["a"]);
  });
  it("leaves a list that isn't loaded yet alone", () => {
    expect(replaceBudget(null, b("a", 100))).toBeNull();
  });
});
