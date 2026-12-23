// Money part 1 security/bug hunt, client side: amount parsing and display edge cases. All checked and found sound
// on ca3b092 (no client bug found); these pin the behaviour.
import { describe, expect, it } from "vitest";
import { nameProblem } from "./categories";
import { MAX_CENTS, amountCents as parseEuros, formatCents, formatEur, parseAmount, storableText } from "./entries";

const cents = (text: string) => {
  const r = parseAmount(text);
  return "cents" in r ? r.cents : null;
};

describe("parseAmount refuses ambiguous or odd input", () => {
  it.each([
    "1.234,56", "1,234.56", "-5", "0", "0,00", ".5", "5.", "1e3", "Infinity", "NaN", "0x10", "1_000",
    "١٢٣", "１２", "−5", "5-", "+5", "1.2.3", "12 34", "99999999999999999999", "10000000000.01", "",
  ])("%j is not an amount", (text) => {
    expect(cents(text)).toBeNull();
  });

  it.each([
    ["12", 1200], ["12.5", 1250], ["12,50", 1250], ["1 234,56", 123456], ["1\u00a0234.56", 123456],
    ["0000000000012", 1200], ["10000000000", MAX_CENTS], ["0.01", 1],
  ] as const)("%j is %d cents", (text, want) => {
    expect(cents(text)).toBe(want);
  });

  it("never loses precision near the maximum (no float)", () => {
    expect(cents("9999999999.99")).toBe(999_999_999_999);
  });
});

describe("parseEuros (budgets)", () => {
  it.each(["-5", "0", "1e3", "1,234.56", "١٢", "€", "12.345", "100000000000"])("%j is refused", (text) => {
    expect(parseEuros(text)).toBeNull();
  });
});

describe("formatting is integer only", () => {
  it("formats large and odd values without float artefacts", () => {
    expect(formatEur(1_000_000_000_000)).toBe("€10,000,000,000.00");
    expect(formatEur(0.1 + 0.2)).toBe("—");
    expect(formatEur("12345678901234567890")).toBe("€123,456,789,012,345,678.90");
    expect(formatCents(-5, "USD")).toBe("-0.05 USD");
  });
});

describe("text the server refuses is refused before saving (a refused document would stall the sync queue)", () => {
  it.each(["a\u0000b", "x\ud83d", "\udc00y", "a\udc00\ud83d"])("%j can't be saved", (text) => {
    expect(storableText(text)).toBe(false);
    expect(nameProblem(text, "business", [])).not.toBe("");
  });
  it.each(["", "lunch", "café 😀", "\u2028"])("%j can", (text) => {
    expect(storableText(text)).toBe(true);
  });
});
