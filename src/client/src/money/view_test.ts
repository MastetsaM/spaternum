import { describe, expect, it } from "vitest";
import { LIST_OF, addMonths, monthLabel, parseView, thisMonth, viewPath } from "./view";

const today = new Date(2026, 11, 23); // local time, so this passes in any time zone

describe("parseView", () => {
  it("defaults to entries, business and this month", () => {
    expect(parseView({}, "", today)).toEqual({ view: "entries", id: null, book: "business", month: "2026-12" });
  });

  it("reads the view, book and month", () => {
    expect(parseView({ view: "budgets" }, "?book=personal&month=2025-03", today)).toEqual({
      view: "budgets",
      id: null,
      book: "personal",
      month: "2025-03",
    });
  });

  it("replaces unknown values with the defaults", () => {
    expect(parseView({ view: "charts", id: "x" }, "?book=family&month=2026-13", today)).toEqual({
      view: "entries",
      id: null,
      book: "business",
      month: "2026-12",
    });
    for (const month of ["2026-00", "2026-1", "26-01", "2026-01-05", ""]) {
      expect(parseView({}, `?month=${month}`, today).month).toBe("2026-12");
    }
  });

  it("gives the form an id: new by default, else the entry's", () => {
    expect(parseView({ view: "entry" }, "", today).id).toBe("new");
    expect(parseView({ view: "entry", id: "abc" }, new URLSearchParams("book=personal"), today)).toEqual({
      view: "entry",
      id: "abc",
      book: "personal",
      month: "2026-12",
    });
  });

  it("gives the subscription and invoice forms an id too", () => {
    for (const view of ["subscription", "invoice"] as const) {
      expect(parseView({ view }, "", today)).toMatchObject({ view, id: "new" });
      expect(parseView({ view, id: "abc" }, "", today)).toMatchObject({ view, id: "abc" });
    }
  });

  it("drops an id outside a form", () => {
    for (const view of ["totals", "entries", "subscriptions", "invoices"] as const) {
      expect(parseView({ view, id: "abc" }, "", today)).toMatchObject({ view, id: null });
    }
  });
});

describe("viewPath", () => {
  it("writes the address, and reads back the same state", () => {
    const states = [
      { view: "entries", id: null, book: "business", month: "2026-12" },
      { view: "categories", id: null, book: "personal", month: "2027-01" },
      { view: "entry", id: "new", book: "personal", month: "2026-02" },
      { view: "entry", id: "4f0c", book: "business", month: "2026-02" },
      { view: "subscriptions", id: null, book: "business", month: "2026-12" },
      { view: "subscription", id: "4f0c", book: "personal", month: "2026-12" },
      { view: "invoices", id: null, book: "personal", month: "2026-12" },
      { view: "invoice", id: "new", book: "business", month: "2026-12" },
    ] as const;
    for (const state of states) {
      const path = viewPath(state);
      const [pathname, search] = path.split("?");
      const [, , view, id] = pathname.split("/");
      expect(parseView({ view, id }, search, today)).toEqual(state);
    }
    expect(viewPath(states[2])).toBe("/money/entry/new?book=personal&month=2026-02");
  });
});

describe("LIST_OF", () => {
  it("names the list each form belongs to, and nothing for a list", () => {
    expect(LIST_OF).toEqual({ entry: "entries", subscription: "subscriptions", invoice: "invoices" });
    expect(LIST_OF.totals).toBeUndefined();
  });
});

describe("months", () => {
  it("thisMonth pads the month", () => {
    expect(thisMonth(new Date(2026, 0, 31))).toBe("2026-01");
  });

  it("addMonths crosses year ends both ways", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-05", 0)).toBe("2026-05");
    expect(addMonths("2026-11", 14)).toBe("2028-01");
    expect(addMonths("2026-02", -26)).toBe("2023-12");
  });

  it("monthLabel is short", () => {
    expect(monthLabel("2026-12")).toBe("Dec 2026");
    expect(monthLabel("2027-01")).toBe("Jan 2027");
  });
});
