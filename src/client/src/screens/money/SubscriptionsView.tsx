// The book's subscriptions, the next to renew first (money/12-subscriptions_spec.md). Everything comes from the local
// database, so it works offline. The month switch has no effect here. Props are fixed by the contract
// (money/10-contract2_spec.md).

import { Plus } from "lucide-react";
import { formatCents, today } from "../../money/entries";
import { useSubscriptions } from "../../money/store";
import { longDay, periodLabel, subscriptionRows } from "../../money/subscriptions";
import { BOOK_LABELS } from "../../money/types";
import type { ViewProps } from "./props";

export function SubscriptionsView({ book, month, navigate }: ViewProps) {
  const subs = useSubscriptions();
  const rows = subs ? subscriptionRows(subs, book, today(new Date())) : [];
  const open = (id: string) => navigate({ view: "subscription", id, book, month });

  return (
    <div className="money-entries money-subs">
      <div className="money-entries-bar">
        <h2>Subscriptions · {BOOK_LABELS[book]}</h2>
        <button className="primary pc-only-money" onClick={() => open("new")}>
          <Plus size={16} /> Subscription
        </button>
      </div>

      {subs === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">No subscriptions in {BOOK_LABELS[book]} yet.</p>
      ) : (
        <ul className="money-list">
          {rows.map(({ sub, next }) => (
            <li key={sub.id}>
              <button className="money-row" onClick={() => open(sub.id)}>
                <span className="money-row-main">
                  <span className="money-row-title">{sub.name}</span>
                  <span className="money-row-meta">
                    {periodLabel(sub.period_months)} · next {longDay(next)}
                  </span>
                </span>
                <span className="money-row-amount">{formatCents(sub.amount_cents, sub.currency)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <button className="primary money-fab" aria-label="New subscription" title="New subscription" onClick={() => open("new")}>
        <Plus size={22} />
      </button>
    </div>
  );
}
