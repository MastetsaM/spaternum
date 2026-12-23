import { describe, expect, it } from "vitest";
import type { MoneyCategory, MoneyEntry } from "../sync/db";
import {
  CURRENCIES,
  centsToText,
  changeBook,
  changeKind,
  currencyOptions,
  defaultDay,
  ecbHint,
  entriesFor,
  entryTitle,
  firstLine,
  formatCents,
  formatEur,
  formChanged,
  formFromEntry,
  isDay,
  longMonth,
  MAX_CENTS,
  monthSums,
  newEntry,
  parseAmount,
  preselectCategory,
  readLastUsed,
  rememberUsed,
  showsRecalc,
  side,
  toDocument,
  validateEntry,
  categoryChoices,
  type EntryForm,
} from "./entries";

const T = "2026-12-01T10:00:00Z";

function entry(over: Partial<MoneyEntry>): MoneyEntry {
  return {
    id: over.id ?? "e",
    created_at: T,
    updated_at: T,
    book: "business",
    kind: "expense",
    to_book: null,
    occurred_on: "2026-12-10",
    amount_cents: 1000,
    currency: "EUR",
    category_id: "cat-soft",
    note: "",
    client_id: null,
    project_id: null,
    eur_rate: null,
    rate_on: null,
    eur_cents: null,
    ...over,
  };
}

function category(id: string, book: "business" | "personal", name: string, hidden = false): MoneyCategory {
  return { id, book, name, hidden, created_at: T, updated_at: T };
}

const CATS = [
  category("cat-soft", "business", "Software"),
  category("cat-old", "business", "Old stuff", true),
  category("cat-food", "personal", "Food"),
  category("cat-hard", "business", "Hardware"),
];

describe("parseAmount", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12.50", 1250],
    ["12,50", 1250],
    ["12,5", 1250],
    ["1 234,56", 123456],
    ["1 234 567.8", 123456780],
    ["1234.56", 123456],
    ["  7  ", 700],
    ["0.01", 1],
    ["007", 700],
    ["1\u00a0234,56", 123456], // a no-break space, as a phone keyboard or a paste may give
    ["10 000 000 000.00", MAX_CENTS],
    ["10000000000", MAX_CENTS],
  ])("%s → %i cents", (text, cents) => {
    expect(parseAmount(text)).toEqual({ cents });
  });

  it.each([
    ["", "Type an amount"],
    ["   ", "Type an amount"],
    ["0", "Must be more than 0"],
    ["0.00", "Must be more than 0"],
    ["-1", "Must be more than 0"],
    ["1.234", "At most 2 decimals"],
    ["12.505", "At most 2 decimals"],
    ["1,234.56", "Use one decimal mark, e.g. 1234.56"],
    ["1.234,56", "Use one decimal mark, e.g. 1234.56"],
    ["1.2.3", "Use one decimal mark, e.g. 1234.56"],
    ["abc", "Type a number, e.g. 12.50"],
    ["12a", "Type a number, e.g. 12.50"],
    ["1e3", "Type a number, e.g. 12.50"],
    ["+5", "Type a number, e.g. 12.50"],
    ["12.", "Type a number, e.g. 12.50"],
    [".5", "Type a number, e.g. 12.50"],
    ["12 34", "Type a number, e.g. 12.50"],
    ["10 000 000 000.01", "At most 10 000 000 000.00"],
    ["99999999999999999999", "At most 10 000 000 000.00"],
  ])("%j is refused: %s", (text, error) => {
    expect(parseAmount(text)).toEqual({ error });
  });

  it("the limit minus one cent is fine", () => {
    expect(parseAmount("9 999 999 999.99")).toEqual({ cents: MAX_CENTS - 1 });
  });
});

describe("formatting", () => {
  it("shows EUR with € and others with the code", () => {
    expect(formatCents(1250, "EUR")).toBe("€12.50");
    expect(formatCents(123456, "USD")).toBe("1,234.56 USD");
    expect(formatCents(5, "GBP")).toBe("0.05 GBP");
    expect(formatCents(MAX_CENTS, "EUR")).toBe("€10,000,000,000.00");
  });

  it("formatEur shows a dash without a value", () => {
    expect(formatEur(null)).toBe("—");
    expect(formatEur(undefined)).toBe("—");
    expect(formatEur(0)).toBe("€0.00");
  });

  it("centsToText is what parseAmount reads back", () => {
    for (const cents of [1, 50, 1250, 123456, MAX_CENTS]) expect(parseAmount(centsToText(cents))).toEqual({ cents });
  });

  it("months and first lines", () => {
    expect(longMonth("2026-12")).toBe("December 2026");
    expect(firstLine("\n  Lunch with A.  \nmore")).toBe("Lunch with A.");
    expect(firstLine("")).toBe("");
  });
});

describe("dates", () => {
  it("isDay accepts only real days", () => {
    expect(isDay("2026-12-31")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-12-1")).toBe(false);
    expect(isDay("")).toBe(false);
  });

  it("a new entry's day is today in the month shown, else that month's first day", () => {
    const now = new Date(2026, 11, 23);
    expect(defaultDay("2026-12", now)).toBe("2026-12-23");
    expect(defaultDay("2026-10", now)).toBe("2026-10-01");
  });
});

describe("currencies", () => {
  it("EUR, USD, GBP, CHF first, then alphabetical", () => {
    expect(CURRENCIES.slice(0, 4)).toEqual(["EUR", "USD", "GBP", "CHF"]);
    const rest = CURRENCIES.slice(4);
    expect(rest).toEqual([...rest].sort());
    expect(new Set(CURRENCIES).size).toBe(CURRENCIES.length);
  });

  it("the last foreign currency is offered second; a typed code is added", () => {
    expect(currencyOptions("JPY").slice(0, 2)).toEqual(["EUR", "JPY"]);
    expect(currencyOptions(null).slice(0, 2)).toEqual(["EUR", "USD"]);
    expect(currencyOptions("AOA").slice(0, 2)).toEqual(["EUR", "AOA"]);
    expect(currencyOptions(null, "XBT")).toContain("XBT");
    expect(currencyOptions("bad")).toEqual(CURRENCIES);
  });
});

describe("side and entriesFor", () => {
  const transfer = entry({ id: "t", kind: "transfer", book: "business", to_book: "personal", category_id: null });

  it("side", () => {
    expect(side(entry({ kind: "income" }), "business")).toBe("in");
    expect(side(entry({ kind: "expense" }), "business")).toBe("out");
    expect(side(transfer, "business")).toBe("out");
    expect(side(transfer, "personal")).toBe("in");
  });

  it("a transfer shows in both books", () => {
    expect(entriesFor([transfer], "business", "2026-12").map((e) => e.id)).toEqual(["t"]);
    expect(entriesFor([transfer], "personal", "2026-12").map((e) => e.id)).toEqual(["t"]);
  });

  it("leaves out archived entries, other books and other months; the month's last day is in", () => {
    const list = [
      entry({ id: "last", occurred_on: "2026-12-31" }),
      entry({ id: "next", occurred_on: "2027-01-01" }),
      entry({ id: "before", occurred_on: "2026-11-30" }),
      { ...entry({ id: "gone" }), _deleted: true },
      entry({ id: "personal", book: "personal", category_id: "cat-food" }),
    ];
    expect(entriesFor(list, "business", "2026-12").map((e) => e.id)).toEqual(["last"]);
  });

  it("newest day first, then newest written", () => {
    const list = [
      entry({ id: "a", occurred_on: "2026-12-02", created_at: "2026-12-02T09:00:00Z" }),
      entry({ id: "b", occurred_on: "2026-12-05", created_at: "2026-12-01T09:00:00Z" }),
      entry({ id: "c", occurred_on: "2026-12-02", created_at: "2026-12-03T09:00:00Z" }),
    ];
    expect(entriesFor(list, "business", "2026-12").map((e) => e.id)).toEqual(["b", "c", "a"]);
  });

  it("titles", () => {
    expect(entryTitle(entry({}), "business", CATS)).toBe("Software");
    expect(entryTitle(entry({ category_id: "cat-old" }), "business", CATS)).toBe("Old stuff (archived)");
    expect(entryTitle(entry({ category_id: "nope" }), "business", CATS)).toBe("Category (not on this device)");
    expect(entryTitle(transfer, "business", CATS)).toBe("Transfer to Personal");
    expect(entryTitle(transfer, "personal", CATS)).toBe("Transfer from Business");
  });
});

describe("monthSums", () => {
  it("sums euros by side, counts a fresh EUR entry by its amount and a USD one without a rate as waiting", () => {
    const list = [
      entry({ id: "fresh", amount_cents: 1250 }), // EUR, just written: no eur_cents yet
      entry({ id: "usd", currency: "USD", amount_cents: 5000 }), // waiting
      entry({ id: "usd2", currency: "USD", amount_cents: 1082, eur_rate: "1.082", eur_cents: 1000 }),
      entry({ id: "inc", kind: "income", amount_cents: 30000, eur_cents: 30000, eur_rate: "1" }),
      entry({ id: "tr", kind: "transfer", to_book: "personal", category_id: null, amount_cents: 700 }),
      entry({ id: "other", occurred_on: "2026-11-05", amount_cents: 99 }),
    ];
    expect(monthSums(list, "business", "2026-12")).toEqual({ in_eur: 30000, out_eur: 1250 + 1000 + 700, waiting: 1 });
    expect(monthSums(list, "personal", "2026-12")).toEqual({ in_eur: 700, out_eur: 0, waiting: 0 });
  });
});

describe("the form", () => {
  const now = new Date(2026, 11, 23);
  const base = (): EntryForm => ({ ...newEntry({ book: "business", month: "2026-12", category_id: "cat-soft" }, now, "id1"), amount: "12,50" });

  it("a new entry is an expense in EUR today, with the given category", () => {
    expect(newEntry({ book: "personal", month: "2026-12" }, now, "x")).toEqual({
      id: "x",
      amount: "",
      kind: "expense",
      category_id: null,
      currency: "EUR",
      occurred_on: "2026-12-23",
      book: "personal",
      to_book: null,
      note: "",
      client_id: null,
      project_id: null,
    });
  });

  it("a valid expense has no errors", () => {
    expect(validateEntry(base(), CATS)).toEqual({});
  });

  it("amount, currency, date and note errors", () => {
    expect(validateEntry({ ...base(), amount: "" }, CATS)).toEqual({ amount: "Type an amount" });
    expect(validateEntry({ ...base(), currency: "usd" }, CATS)).toEqual({ currency: "Three letters, e.g. USD" });
    expect(validateEntry({ ...base(), currency: "EURO" }, CATS).currency).toBeDefined();
    expect(validateEntry({ ...base(), occurred_on: "2026-02-30" }, CATS)).toEqual({ occurred_on: "Pick a real date" });
    expect(validateEntry({ ...base(), occurred_on: "" }, CATS).occurred_on).toBeDefined();
    expect(validateEntry({ ...base(), note: "x".repeat(2001) }, CATS)).toEqual({ note: "At most 2000 characters" });
    expect(validateEntry({ ...base(), note: "pasted\u0000" }, CATS).note).toMatch(/can't be saved/);
    expect(validateEntry({ ...base(), note: "half \ud83d" }, CATS).note).toMatch(/can't be saved/);
  });

  it("income and expense need a visible category of the same book", () => {
    expect(validateEntry({ ...base(), category_id: null }, CATS)).toEqual({ category_id: "Pick a category" });
    expect(validateEntry({ ...base(), category_id: "cat-food" }, CATS)).toEqual({ category_id: "Pick a Business category" });
    expect(validateEntry({ ...base(), category_id: "cat-old" }, CATS)).toEqual({ category_id: "This category is archived" });
    expect(validateEntry({ ...base(), category_id: "gone" }, CATS)).toEqual({ category_id: "This category isn't on this device" });
  });

  it("an existing entry keeps its hidden category", () => {
    expect(validateEntry({ ...base(), category_id: "cat-old" }, CATS, "cat-old")).toEqual({});
  });

  it("a transfer needs the other book and no category, client or project", () => {
    const t: EntryForm = { ...base(), kind: "transfer", category_id: null, to_book: "personal" };
    expect(validateEntry(t, CATS)).toEqual({});
    expect(validateEntry({ ...t, to_book: null }, CATS)).toEqual({ to_book: "Pick the book the money goes to" });
    expect(validateEntry({ ...t, to_book: "business" }, CATS)).toEqual({ to_book: "Pick the other book" });
    expect(validateEntry({ ...t, category_id: "cat-soft", client_id: "c", project_id: "p" }, CATS)).toEqual({
      category_id: "A transfer has no category",
      client_id: "A transfer has no client",
      project_id: "A transfer has no project",
    });
  });

  it("switching kind and book keeps the form valid", () => {
    const pick = (book: "business" | "personal") => (book === "business" ? "cat-soft" : "cat-food");
    const t = changeKind({ ...base(), client_id: "c" }, "transfer", pick);
    expect(t).toMatchObject({ kind: "transfer", to_book: "personal", category_id: null, client_id: null });
    expect(validateEntry(t, CATS)).toEqual({});
    expect(changeBook(t, "personal", pick)).toMatchObject({ book: "personal", to_book: "business" });
    const back = changeKind(t, "income", pick);
    expect(back).toMatchObject({ kind: "income", to_book: null, category_id: "cat-soft" });
    expect(changeBook(back, "personal", pick).category_id).toBe("cat-food");
    expect(changeKind(back, "expense", pick).category_id).toBe("cat-soft");
  });

  it("toDocument writes integer cents and nulls what a transfer can't have", () => {
    const doc = toDocument({ ...base(), kind: "transfer", to_book: "personal", note: "x" }, null, T);
    expect(doc).toMatchObject({ amount_cents: 1250, kind: "transfer", to_book: "personal", category_id: null, created_at: T });
    expect(Number.isInteger(doc.amount_cents)).toBe(true);
    expect(() => toDocument({ ...base(), amount: "x" }, null, T)).toThrow();
  });

  it("an edit keeps the server's euro value unless the amount, currency or date changed", () => {
    const saved = entry({ id: "id1", currency: "USD", amount_cents: 1082, eur_rate: "1.082", rate_on: "2026-12-10", eur_cents: 1000 });
    const form = formFromEntry(saved);
    expect(form.amount).toBe("10.82");
    expect(showsRecalc(saved, form)).toBe(false);
    expect(toDocument({ ...form, note: "new" }, saved, T)).toMatchObject({ eur_cents: 1000, eur_rate: "1.082", created_at: T });
    for (const change of [{ amount: "11" }, { currency: "GBP" }, { occurred_on: "2026-12-11" }]) {
      expect(showsRecalc(saved, { ...form, ...change })).toBe(true);
      expect(toDocument({ ...form, ...change }, saved, T)).toMatchObject({ eur_cents: null, eur_rate: null, rate_on: null });
    }
    expect(showsRecalc(entry({}), { ...formFromEntry(entry({})), amount: "1" })).toBe(false); // no rate yet
    expect(formChanged(form, { ...form })).toBe(false);
    expect(formChanged(form, { ...form, note: "n" })).toBe(true);
  });

  it("category choices: the book's visible ones by name, plus the entry's hidden one", () => {
    expect(categoryChoices(CATS, "business", null).map((c) => c.id)).toEqual(["cat-hard", "cat-soft"]);
    expect(categoryChoices(CATS, "business", "cat-old").map((c) => c.id)).toEqual(["cat-hard", "cat-old", "cat-soft"]);
  });
});

describe("last used", () => {
  it("reads broken storage as nothing remembered", () => {
    expect(readLastUsed(null)).toEqual({ category: {}, currency: null });
    expect(readLastUsed("{not json")).toEqual({ category: {}, currency: null });
    expect(readLastUsed('{"category":{"business":5},"currency":"usd"}')).toEqual({ category: {}, currency: null });
  });

  it("remembers the category per book and the last non-EUR currency", () => {
    let last = readLastUsed(null);
    last = rememberUsed(last, { book: "business", category_id: "cat-soft", currency: "USD" });
    last = rememberUsed(last, { book: "personal", category_id: "cat-food", currency: "EUR" });
    expect(last).toEqual({ category: { business: "cat-soft", personal: "cat-food" }, currency: "USD" });
    expect(readLastUsed(JSON.stringify(last))).toEqual(last);
  });

  it("preselects only a visible category of that book", () => {
    const last = { category: { business: "cat-old", personal: "cat-food" }, currency: null };
    expect(preselectCategory(last, "business", CATS)).toBeNull();
    expect(preselectCategory(last, "personal", CATS)).toBe("cat-food");
    expect(preselectCategory({ category: { business: "cat-food" }, currency: null }, "business", CATS)).toBeNull();
  });
});

describe("ecbHint", () => {
  it("only for a currency the ECB doesn't publish, once it has published later days", () => {
    const aoa = { currency: "AOA", occurred_on: "2026-12-10", eur_cents: null };
    expect(ecbHint(aoa, "2026-12-11")).toBe("The ECB doesn't publish this currency");
    expect(ecbHint(aoa, "2026-12-10")).toBeNull();
    expect(ecbHint(aoa, null)).toBeNull();
    expect(ecbHint({ ...aoa, currency: "USD" }, "2026-12-11")).toBeNull();
    expect(ecbHint({ ...aoa, eur_cents: 5 }, "2026-12-11")).toBeNull();
  });
});
