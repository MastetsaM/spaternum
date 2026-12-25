// The invoices list. A stub: money/13-invoices_spec.md fills it. Props are fixed by the contract
// (money/10-contract2_spec.md).

import type { ViewProps } from "./props";

export function InvoicesView(_props: ViewProps) {
  return <h2 className="money-report-title">Invoices</h2>;
}
