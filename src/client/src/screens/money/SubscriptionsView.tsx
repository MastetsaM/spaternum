// The subscriptions list. A stub: money/12-subscriptions_spec.md fills it. Props are fixed by the contract
// (money/10-contract2_spec.md).

import type { ViewProps } from "./props";

export function SubscriptionsView(_props: ViewProps) {
  return <h2 className="money-report-title">Subscriptions</h2>;
}
