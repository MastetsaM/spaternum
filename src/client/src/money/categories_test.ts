import { describe, expect, it } from "vitest";
import type { MoneyCategory } from "../sync/db";
import {
  archivedCategory,
  bookCategories,
  cleanName,
  nameKey,
  nameProblem,
  newCategory,
  renamedCategory,
  restoredCategory,
} from "./categories";

const T0 = "2026-12-01T10:00:00.000Z";
const T1 = "2026-12-23T08:00:00.000Z";
const cat = (id: string, name: string, book: "business" | "personal" = "business", hidden = false): MoneyCategory => ({
  id,
  book,
  name,
  hidden,
  created_at: T0,
  updated_at: T0,
});
const all = [cat("1", "Software"), cat("2", "food"), cat("3", "Travel", "business", true), cat("4", "Food", "personal"), cat("5", "Ads")];

describe("names", () => {
  it("compares trimmed, case-insensitive, inner spaces collapsed", () => {
    expect(nameKey("  Client   Work ")).toBe("client work");
    expect(cleanName("  Client   Work ")).toBe("Client Work");
  });
});

describe("bookCategories", () => {
  it("lists one book's active categories by name", () => {
    expect(bookCategories(all, "business").map((c) => c.name)).toEqual(["Ads", "food", "Software"]);
  });
  it("lists the archived ones separately", () => {
    expect(bookCategories(all, "business", true).map((c) => c.name)).toEqual(["Travel"]);
    expect(bookCategories(all, "personal", true)).toEqual([]);
  });
});

describe("nameProblem", () => {
  it("refuses a name used by another active category of the same book, ignoring case and spaces", () => {
    expect(nameProblem("  FOOD ", "business", all)).toBe("Business already has “food”.");
    expect(nameProblem("software", "business", all)).toBe("Business already has “Software”.");
  });
  it("allows the same name in the other book", () => {
    expect(nameProblem("Software", "personal", all)).toBe("");
  });
  it("allows the name of an archived category", () => {
    expect(nameProblem("travel", "business", all)).toBe("");
  });
  it("lets a category keep its own name when renamed (case change)", () => {
    expect(nameProblem("FOOD", "business", all, "2")).toBe("");
  });
  it("refuses an empty or blank name", () => {
    expect(nameProblem("", "business", all)).toBe("A category needs a name.");
    expect(nameProblem("   ", "business", all)).toBe("A category needs a name.");
  });
  it("refuses a name over 80 characters", () => {
    expect(nameProblem("x".repeat(80), "business", all)).toBe("");
    expect(nameProblem("x".repeat(81), "business", all)).toMatch(/at most 80/);
  });
  it("refuses restoring a category whose name an active one took meanwhile", () => {
    const withNew = [...all, cat("6", "travel")];
    expect(nameProblem("Travel", "business", withNew, "3")).toBe("Business already has “travel”.");
  });
});

describe("rows to write", () => {
  it("makes a new active category with a clean name", () => {
    expect(newCategory("personal", "  Pets  ", "new-id", T1)).toEqual({
      id: "new-id",
      book: "personal",
      name: "Pets",
      hidden: false,
      created_at: T1,
      updated_at: T1,
    });
  });
  it("renames: name and updated_at change, book and hidden never do", () => {
    const r = renamedCategory(cat("2", "food"), " Groceries ", T1);
    expect(r).toEqual({ ...cat("2", "food"), name: "Groceries", updated_at: T1 });
  });
  it("archives: hidden flips, updated_at set, book and name unchanged", () => {
    const r = archivedCategory(cat("1", "Software"), T1);
    expect(r).toEqual({ ...cat("1", "Software"), hidden: true, updated_at: T1 });
  });
  it("restores: hidden flips back, updated_at set, book unchanged", () => {
    const r = restoredCategory(cat("3", "Travel", "business", true), T1);
    expect(r).toEqual({ ...cat("3", "Travel"), hidden: false, updated_at: T1 });
    expect(r.book).toBe("business");
  });
  it("doesn't change the row it was given", () => {
    const before = cat("1", "Software");
    archivedCategory(before, T1);
    expect(before.hidden).toBe(false);
  });
});
