// Attacks on money part 2's client rules: renewals against a slow reference, subscriptions that would stop the sync
// queue or the calendar, and dates at the ends of the calendar. A failing test here is a bug found, named for it.

import { describe, expect, it } from "vitest";
import type { MoneySubscription } from "../sync/db";
import { isDay, longDay } from "./entries";
import { addDays, changeDate, newInvoice, toInvoice, validateInvoice } from "./invoices";
import {
  newSubscription,
  nextRenewal,
  renewalItems,
  renewalsBetween,
  subscriptionRows,
  toSubscription,
  validateSubscription,
} from "./subscriptions";

const sub = (fields: Partial<MoneySubscription> = {}): MoneySubscription => ({
  id: "s1",
  book: "business",
  name: "Adobe CC",
  amount_cents: 1250,
  currency: "EUR",
  period_months: 1,
  renews_on: "2027-01-31",
  created_at: "2026-12-25T10:00:00.000Z",
  updated_at: "2026-12-25T10:00:00.000Z",
  ...fields,
});

/** The same numbers every run (mulberry32). */
function random(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const text = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Slow and simple: walks every month from the start, no Temporal, and keeps the renewals in the range. */
function slowRenewals(renewsOn: string, period: number, from: string, to: string): string[] {
  const [y0, m0, d0] = renewsOn.split("-").map(Number);
  const found: string[] = [];
  for (let passed = 0, y = y0, m = m0; ; passed++) {
    const day = text(y, m, Math.min(d0, daysIn(y, m)));
    if (day > to) return found;
    if (passed % period === 0 && day >= from) found.push(day);
    if (++m > 12) [y, m] = [y + 1, 1];
  }
}

describe("renewals", () => {
  it("equal a slow reference over random cases", () => {
    const r = random(1);
    const day = (first: number, years: number) => {
      const [y, m] = [first + r(years), 1 + r(12)];
      return text(y, m, r(3) ? 28 + r(daysIn(y, m) - 27) : 1 + r(28)); // mostly month ends
    };
    for (let i = 0; i < 3000; i++) {
      const s = { renews_on: day(2015, 20), period_months: 1 + r(r(2) ? 12 : 120) };
      const from = day(2010, 30);
      const to = addDays(from, r(400));
      expect(renewalsBetween(s, from, to), JSON.stringify({ s, from, to })).toEqual(
        slowRenewals(s.renews_on, s.period_months, from, to),
      );
      expect(nextRenewal(s, from), JSON.stringify({ s, from })).toBe(slowRenewals(s.renews_on, s.period_months, from, "2060-12-31")[0]);
    }
  });

  it("work at both ends of the calendar, at once", () => {
    const started = performance.now();
    expect(renewalsBetween(sub({ renews_on: "0001-01-31" }), "2026-02-01", "2026-03-31")).toEqual(["2026-02-28", "2026-03-31"]);
    expect(renewalsBetween(sub({ renews_on: "9999-11-30" }), "9999-01-01", "9999-12-31")).toEqual(["9999-11-30", "9999-12-30"]);
    expect(nextRenewal(sub({ renews_on: "9999-12-31", period_months: 120 }), "2026-12-25")).toBe("9999-12-31");
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("one the server would refuse doesn't take the whole calendar down", () => {
    // The server's rules keep these out, and the local database checks nothing: a row edited in Postgres is enough.
    // -120 and not -1: with -1 the same loop froze a PC for 10 s before Temporal ran out of dates
    for (const bad of [{ period_months: 0 }, { period_months: -120 }, { period_months: 1.5 }, { renews_on: "" }, { renews_on: "2027-02-30" }]) {
      const items = () => renewalItems([sub({ id: "bad", ...bad }), sub()], "2027-01-01", "2027-01-31");
      expect(items, JSON.stringify(bad)).not.toThrow();
      expect(items().some((i) => i.key.startsWith("subscriptions:s1:")), JSON.stringify(bad)).toBe(true);
    }
  });

  it("one the server would refuse doesn't take the subscriptions list down", () => {
    const rows = () => subscriptionRows([sub({ id: "bad", period_months: 0 }), sub()], "business", "2027-01-01");
    expect(rows).not.toThrow();
  });
});

describe("the subscription form", () => {
  // Rust's trim(), which the server uses, and the server's rules (money/tables.py, Subscription)
  const SPACE = "\\u0009-\\u000d\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
  const trimmed = (s: string) => s.replace(new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "g"), "");

  it("never lets out a document the server refuses (it would stop the sync queue)", () => {
    const r = random(2);
    const pieces = ["a", "é", "😀", "\ud83d", "\ude00", "\0", "\u0085", "\ufeff", "\u200b", "\u00a0", " ", "\n", "\u3000", "\u180e", "x".repeat(39), "=", "\u202e"];
    const pick = (list: string[]) => list[r(list.length)];
    const amounts = ["1", "0", "0,01", "10 000 000 000", "10000000000.01", "1e3", "-1", "٣", "1.234,5", "€ 5", "  7 ", "00012.5", "1.", ".5"];
    const days = ["0000-01-01", "0001-01-01", "9999-12-31", "10000-01-01", "2027-02-29", "2028-02-29", "", "2027-1-1", "+002027-01-01"];
    let valid = 0;
    for (let i = 0; i < 5000; i++) {
      const form = {
        ...newSubscription("business", new Date(2026, 11, 25), "s1"),
        name: Array.from({ length: r(6) }, () => pick(pieces)).join(""),
        amount: pick(amounts),
        currency: pick(["EUR", "USD", "usd", "EURO", "ÅÅÅ", "US\n", "USD\n", ""]),
        renews_on: pick(days),
      };
      if (Object.keys(validateSubscription(form)).length) {
        expect(() => toSubscription(form, null, "2026-12-25T10:00:00.000Z")).toThrow();
        continue;
      }
      valid++;
      const doc = toSubscription(form, null, "2026-12-25T10:00:00.000Z");
      const name = trimmed(doc.name);
      expect([...name].length).toBeGreaterThan(0);
      expect([...name].length).toBeLessThanOrEqual(80);
      expect(() => encodeURIComponent(name)).not.toThrow(); // it throws on half of an emoji pair
      expect(name).not.toContain("\0");
      expect(Number.isInteger(doc.amount_cents) && doc.amount_cents > 0 && doc.amount_cents <= 1e12).toBe(true);
      expect(doc.currency).toMatch(/^[A-Z]{3}$/);
      expect(doc.currency.length).toBe(3);
      expect(doc.renews_on >= "0001-01-01" && doc.renews_on.length === 10).toBe(true);
    }
    expect(valid).toBeGreaterThan(50);
  });
});

describe("invoice dates", () => {
  it("a year typed as 26 isn't read as 1926", () => {
    expect(addDays("0026-12-25", 30)).toBe("0027-01-24");
    expect(longDay("0026-12-25")).not.toContain("1926");
  });

  it("the due date that follows the date is a real day, or the form says so", () => {
    for (const day of ["2028-02-29", "9999-12-31", "9999-12-01"]) {
      const form = changeDate({ ...newInvoice("business", new Date(2026, 11, 25)), number: "1", client_id: "c", amount: "1" }, day, true);
      if (isDay(form.due_on)) expect(toInvoice(form).due_on >= day).toBe(true);
      else expect(validateInvoice(form).due_on).toBeTruthy();
    }
  });
});
