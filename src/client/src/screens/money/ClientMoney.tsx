// The "Money" box on a client's page (money/03-reports_spec.md): this year's income, expenses and net per book (only
// books with something), with "All time" as a toggle. Online only. Whatever goes wrong stays inside the box: a failed
// call shows "Money totals need the server" with Retry, and an error boundary keeps a crash from taking the page down.
// Props are fixed by the contract (money/00-contract_spec.md).

import { Component, useEffect, useState, type ReactNode } from "react";
import { loadSettings } from "../../api/settings";
import { getClientTotals } from "../../money/api";
import { formatEur } from "../../money/entries";
import { moneyError, partyBooks, rangeFor, waitingNote } from "../../money/reports";
import { BOOK_LABELS, type PartyTotals } from "../../money/types";
import { thisMonth } from "../../money/view";

export type ClientMoneyProps = { clientId: string };

const OFFLINE = "Money totals need the server";

export function ClientMoney(props: ClientMoneyProps) {
  return (
    <BoxBoundary>
      <MoneyBox {...props} />
    </BoxBoundary>
  );
}

function MoneyBox({ clientId }: ClientMoneyProps) {
  const [allTime, setAllTime] = useState(false);
  const [totals, setTotals] = useState<PartyTotals | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setError("");
    setTotals(null);
    const settings = loadSettings();
    if (!settings) {
      setError(OFFLINE);
      return;
    }
    const range = allTime ? {} : rangeFor("year", thisMonth(new Date()));
    getClientTotals(settings, clientId, range).then(
      (answer) => current && setTotals(answer),
      (e) => current && setError(moneyError(e, OFFLINE)),
    );
    return () => {
      current = false;
    };
  }, [clientId, allTime, attempt]);

  const books = totals ? partyBooks(totals) : null;
  return (
    <section className="money-client" aria-label="Money">
      <div className="money-client-head">
        <h3 className="panel-label">Money</h3>
        <span className="money-ranges" role="group" aria-label="Range">
          <button className={allTime ? "" : "on"} aria-pressed={!allTime} onClick={() => setAllTime(false)}>
            This year
          </button>
          <button className={allTime ? "on" : ""} aria-pressed={allTime} onClick={() => setAllTime(true)}>
            All time
          </button>
        </span>
      </div>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!books && !error && <p className="muted">Loading…</p>}
      {books?.length === 0 && <p className="muted">{allTime ? "No money yet." : "No money this year."}</p>}
      {books?.map((b) => (
        <div key={b.book} className="money-client-book">
          <div className="money-row-head">
            <span className="money-name">{BOOK_LABELS[b.book]}</span>
            <span className="money-amount">Net {formatEur(b.netCents)}</span>
          </div>
          <div className="money-meta">
            Income {formatEur(b.incomeCents)} · Expenses {formatEur(b.expenseCents)}
          </div>
          {b.waiting > 0 && <div className="money-meta">{waitingNote(b.waiting)}</div>}
        </div>
      ))}
    </section>
  );
}

/** Keeps a crash inside the box, so the client page around it keeps working. */
class BoxBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("Money box failed", error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="money-client" aria-label="Money">
        <h3 className="panel-label">Money</h3>
        <p className="error">
          Money totals couldn't be shown. <button onClick={() => this.setState({ failed: false })}>Retry</button>
        </p>
      </section>
    );
  }
}
