// The year's invoices and the CSV export, under Totals when the range is "This year". A stub that shows nothing:
// money/13-invoices_spec.md fills it. Props are fixed by the contract (money/10-contract2_spec.md).

import type { Book } from "../../money/types";

export type YearSummaryProps = { book: Book; year: number };

export function YearSummary(_props: YearSummaryProps) {
  return null;
}
