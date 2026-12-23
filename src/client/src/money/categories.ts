// Rules for Money's categories (money/03-reports_spec.md, Categories view): order, the name check, and each change
// as the row to write. Pure: the screen stores the row with putCategory (money/store.ts). "Remove" is archive =
// hidden: true; the row stays on every device so entries keep its name, and the book never changes.

import type { MoneyCategory } from "../sync/db";
import { storableText } from "./entries";
import { BOOK_LABELS, type Book } from "./types";

/** The server's limit (money/00-contract_spec.md, Category.name). */
export const MAX_NAME = 80;

/** How two names are compared: trimmed, inner spaces collapsed, case ignored. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** A name as it is saved: trimmed, inner spaces collapsed. */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** One book's categories by name; `hidden` picks the archived ones (Show archived) or the active ones. */
export function bookCategories(categories: MoneyCategory[], book: Book, hidden = false): MoneyCategory[] {
  return categories
    .filter((c) => c.book === book && c.hidden === hidden)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id));
}

/**
 * Why a name can't be used in this book, or "" when it can: empty, too long, or already used by another active
 * category of the same book ("Business already has “Food”."). `exceptId` is the category being renamed or restored.
 */
export function nameProblem(name: string, book: Book, categories: MoneyCategory[], exceptId: string | null = null): string {
  const clean = cleanName(name);
  if (!clean) return "A category needs a name.";
  if (clean.length > MAX_NAME) return `A name can have at most ${MAX_NAME} characters.`;
  if (!storableText(clean)) return "The name has a character that can't be saved (remove what was pasted).";
  const key = nameKey(clean);
  const same = categories.find((c) => c.id !== exceptId && c.book === book && !c.hidden && nameKey(c.name) === key);
  return same ? `${BOOK_LABELS[book]} already has “${same.name}”.` : "";
}

/** A new category (active), for this book. */
export function newCategory(book: Book, name: string, id: string, now: string): MoneyCategory {
  return { id, book, name: cleanName(name), hidden: false, created_at: now, updated_at: now };
}

/** The same category with a new name; book and hidden unchanged. */
export function renamedCategory(category: MoneyCategory, name: string, now: string): MoneyCategory {
  return { ...category, name: cleanName(name), updated_at: now };
}

/** Archived: hidden, kept on every device. */
export function archivedCategory(category: MoneyCategory, now: string): MoneyCategory {
  return { ...category, hidden: true, updated_at: now };
}

/** Restored: shown again (refuse it first with nameProblem if an active category took the name meanwhile). */
export function restoredCategory(category: MoneyCategory, now: string): MoneyCategory {
  return { ...category, hidden: false, updated_at: now };
}
