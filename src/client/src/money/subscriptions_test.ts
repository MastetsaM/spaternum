import { describe, expect, it } from "vitest";
import { longDay } from "./entries";
import type { MoneySubscription } from "../sync/db";
import {
  formFromSubscription,
  newSubscription,
  nextRenewal,
  periodChoices,
  periodLabel,
  renewalItems,
  renewalsBetween,
  subscriptionChanged,
  subscriptionRows,
  toSubscription,
  validateSubscription,
  type SubscriptionForm,
} from "./subscriptions";

const T = "2026-12-01T10:00:00.000Z";
const NOW = "2026-12-25T10:00:00.000Z";

const every = (period_months: number, renews_on: string) => ({ period_months, renews_on });

function sub(over: Partial<MoneySubscription>): MoneySubscription {
  return {
    id: "s",
    created_at: T,
    updated_at: T,
    book: "business",
    name: "Adobe CC",
    amount_cents: 1250,
    currency: "EUR",
    period_months: 1,
    renews_on: "2027-01-31",
    ...over,
  };
}

const form = (over: Partial<SubscriptionForm> = {}): SubscriptionForm => ({ ...formFromSubscription(sub({})), ...over });

describe("renewals in a range", () => {
  it("fall on the last day of shorter months and go back to the 31st", () => {
    expect(renewalsBetween(every(1, "2027-01-31"), "2027-01-01", "2027-05-01")).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    expect(renewalsBetween(every(1, "2027-01-31"), "2028-02-01", "2028-03-31")).toEqual(["2028-02-29", "2028-03-31"]);
  });

  it("handle 29 February every year", () => {
    const leap = every(12, "2028-02-29");
    expect(renewalsBetween(leap, "2029-01-01", "2029-12-31")).toEqual(["2029-02-28"]);
    expect(renewalsBetween(leap, "2032-01-01", "2032-12-31")).toEqual(["2032-02-29"]);
  });

  it("are counted from renews_on for every 3 and 6 months", () => {
    expect(renewalsBetween(every(3, "2026-11-30"), "2026-12-01", "2027-06-30")).toEqual(["2027-02-28", "2027-05-30"]);
    expect(renewalsBetween(every(6, "2026-08-31"), "2026-09-01", "2027-08-31")).toEqual(["2027-02-28", "2027-08-31"]);
  });

  it("include both ends of the range", () => {
    const monthly = every(1, "2027-01-10");
    expect(renewalsBetween(monthly, "2027-02-10", "2027-03-10")).toEqual(["2027-02-10", "2027-03-10"]);
    expect(renewalsBetween(monthly, "2027-02-11", "2027-03-09")).toEqual([]);
    expect(renewalsBetween(monthly, "2027-02-10", "2027-02-10")).toEqual(["2027-02-10"]);
  });

  it("never come before renews_on", () => {
    expect(renewalsBetween(every(1, "2027-01-31"), "2026-01-01", "2027-01-30")).toEqual([]);
    expect(renewalsBetween(every(1, "2027-01-31"), "2026-01-01", "2027-02-01")).toEqual(["2027-01-31"]);
  });

  it("answer at once for a date in year 1", () => {
    const started = performance.now();
    for (let i = 0; i < 200; i++) renewalsBetween(every(1, "0001-01-31"), "2027-02-01", "2027-03-31");
    expect(performance.now() - started).toBeLessThan(1000); // counting up from year 1 takes 24 000 steps each
    expect(renewalsBetween(every(1, "0001-01-31"), "2027-02-01", "2027-03-31")).toEqual(["2027-02-28", "2027-03-31"]);
  });
});

describe("the next renewal", () => {
  it("is today on the day itself", () => {
    expect(nextRenewal(every(1, "2026-12-25"), "2026-12-25")).toBe("2026-12-25");
    expect(nextRenewal(every(1, "2026-01-31"), "2026-02-28")).toBe("2026-02-28");
  });

  it("is one period later the day after", () => {
    expect(nextRenewal(every(1, "2026-12-25"), "2026-12-26")).toBe("2027-01-25");
    expect(nextRenewal(every(12, "2026-12-25"), "2026-12-26")).toBe("2027-12-25");
    expect(nextRenewal(every(1, "2026-01-31"), "2026-03-01")).toBe("2026-03-31");
  });

  it("is renews_on itself while that's in the future", () => {
    expect(nextRenewal(every(3, "2028-06-30"), "2026-12-25")).toBe("2028-06-30");
  });
});

describe("the list", () => {
  it("names the period", () => {
    expect([1, 3, 6, 12, 18, 24].map(periodLabel)).toEqual([
      "every month",
      "every 3 months",
      "every 6 months",
      "every year",
      "every 18 months",
      "every 2 years",
    ]);
  });

  it("writes the day with its year", () => {
    expect(longDay("2027-01-31")).toBe("31 Jan 2027");
  });

  it("has only the book's, by next renewal, then name", () => {
    const rows = subscriptionRows(
      [
        sub({ id: "late", name: "A", renews_on: "2027-03-01" }),
        sub({ id: "z", name: "Zoom", renews_on: "2026-11-28" }),
        sub({ id: "b", name: "Box", renews_on: "2026-12-28" }),
        sub({ id: "other", book: "personal", renews_on: "2026-12-26" }),
      ],
      "business",
      "2026-12-25",
    );
    expect(rows.map((r) => [r.sub.id, r.next])).toEqual([
      ["b", "2026-12-28"],
      ["z", "2026-12-28"],
      ["late", "2027-03-01"],
    ]);
  });
});

describe("the calendar's items", () => {
  it("come from both books, in their own currency, and open the subscription", () => {
    const items = renewalItems(
      [sub({ id: "a" }), sub({ id: "b", book: "personal", name: "Netflix", currency: "USD", amount_cents: 1599 })],
      "2027-01-25",
      "2027-02-28",
    );
    expect(items.map((i) => [i.day, i.title, i.meta])).toEqual([
      ["2027-01-31", "Adobe CC · €12.50", "Renewal · Business"],
      ["2027-02-28", "Adobe CC · €12.50", "Renewal · Business"],
      ["2027-01-31", "Netflix · 15.99 USD", "Renewal · Personal"],
      ["2027-02-28", "Netflix · 15.99 USD", "Renewal · Personal"],
    ]);
    expect(items[0].href).toBe("/money/subscription/a?book=business&month=2027-01");
    expect(new Set(items.map((i) => i.key)).size).toBe(4); // two renewals on one day are two items
  });
});

describe("the form", () => {
  it("starts monthly in EUR, today, in the book shown", () => {
    expect(newSubscription("personal", new Date(2026, 11, 25), "n")).toEqual({
      id: "n",
      name: "",
      amount: "",
      currency: "EUR",
      period_months: 1,
      renews_on: "2026-12-25",
      book: "personal",
    });
  });

  it("offers a stored period that isn't in the list", () => {
    expect(periodChoices(1)).toEqual([1, 3, 6, 12, 24]);
    expect(periodChoices(18)).toEqual([1, 3, 6, 12, 18, 24]);
  });

  it("refuses what the server refuses", () => {
    const bad: [Partial<SubscriptionForm>, string][] = [
      [{ name: "" }, "name"],
      [{ name: "  \u0085 " }, "name"],
      [{ name: "x".repeat(81) }, "name"],
      [{ name: "a\u0000b" }, "name"],
      [{ name: "a\ud83d" }, "name"],
      [{ amount: "0" }, "amount"],
      [{ amount: "" }, "amount"],
      [{ currency: "EURO" }, "currency"],
      [{ currency: "eur" }, "currency"],
      [{ renews_on: "" }, "renews_on"],
      [{ renews_on: "2027-02-29" }, "renews_on"],
    ];
    for (const [change, field] of bad) {
      expect(Object.keys(validateSubscription(form(change)))).toEqual([field]);
      expect(() => toSubscription(form(change), null, NOW)).toThrow("Not saved");
    }
  });

  it("takes 80 characters after trimming; an emoji counts as one", () => {
    expect(validateSubscription(form({ name: `  ${"x".repeat(80)} ` }))).toEqual({});
    expect(validateSubscription(form({ name: "🎵".repeat(80) }))).toEqual({});
  });

  it("writes a new subscription, trimmed, with both times now", () => {
    expect(toSubscription(form({ name: " Adobe CC ", amount: "12,5" }), null, NOW)).toEqual(
      sub({ created_at: NOW, updated_at: NOW }),
    );
  });

  it("keeps created_at and an unlisted period on a change", () => {
    const stored = sub({ period_months: 18 });
    const saved = toSubscription({ ...formFromSubscription(stored), amount: "20" }, stored, NOW);
    expect(saved).toEqual({ ...stored, amount_cents: 2000, updated_at: NOW });
  });

  it("knows unsaved changes", () => {
    expect(subscriptionChanged(form(), form())).toBe(false);
    expect(subscriptionChanged(form(), form({ period_months: 3 }))).toBe(true);
  });
});
