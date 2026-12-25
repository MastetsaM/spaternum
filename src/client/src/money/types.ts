// Money's fixed lists and the API shapes (money/00-contract_spec.md, 10-contract2_spec.md). Every money value is integer cents.

import type { components } from "../api/schema";

type Schemas = components["schemas"];

export const BOOKS = ["business", "personal"] as const;
export type Book = (typeof BOOKS)[number];
export const BOOK_LABELS: Record<Book, string> = { business: "Business", personal: "Personal" };

export const KINDS = ["income", "expense", "transfer"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABELS: Record<Kind, string> = { income: "Income", expense: "Expense", transfer: "Transfer" };

export type Budget = Schemas["Budget"];
export type Totals = Schemas["Totals"];
export type BookTotals = Schemas["BookTotals"];
export type PartyTotals = Schemas["PartyTotals"];
export type RateStatus = Schemas["RateStatus"];

export type Invoice = Schemas["Invoice"]; // amount_cents is in its own currency, eur_cents in EUR
export type NewInvoice = Schemas["NewInvoice"];
export type InvoiceChange = Schemas["InvoiceChange"]; // only the fields that change; null is refused
export type InvoiceTotals = Schemas["InvoiceTotals"];
/** The year's CSV files (GET /api/money/csv). */
export type CsvFile = "summary" | "entries" | "invoices";
