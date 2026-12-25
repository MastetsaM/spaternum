// One subscription: a new one (id "new") or an existing one. A stub: money/12-subscriptions_spec.md fills it. Props are
// fixed by the contract (money/10-contract2_spec.md); onDone() leaves the form (saved or cancelled).

import type { Book } from "../../money/types";
import { Frame } from "./form";

export type SubscriptionFormProps = { id: "new" | string; book: Book; onDone: () => void };

export function SubscriptionForm({ id, onDone }: SubscriptionFormProps) {
  return (
    <Frame back="Subscriptions" onBack={onDone}>
      <h2 className="money-report-title">{id === "new" ? "New subscription" : "Subscription"}</h2>
    </Frame>
  );
}
