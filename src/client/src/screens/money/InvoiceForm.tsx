// One invoice: a new one (id "new") or an existing one. A stub: money/13-invoices_spec.md fills it. Props are fixed by
// the contract (money/10-contract2_spec.md); onDone() leaves the form, navigate() goes to a saved one's own address.

import type { Book } from "../../money/types";
import { Frame } from "./form";
import type { MoneyNavigate } from "./props";

export type InvoiceFormProps = {
  id: "new" | string;
  book: Book;
  month: string;
  navigate: MoneyNavigate;
  onDone: () => void;
};

export function InvoiceForm({ id, onDone }: InvoiceFormProps) {
  return (
    <Frame back="Invoices" onBack={onDone}>
      <h2 className="money-report-title">{id === "new" ? "New invoice" : "Invoice"}</h2>
    </Frame>
  );
}
