// The Totals view (money/03-reports_spec.md): for the book in the address and a range (This month · This year · All
// time), income, expenses and net, transfers on their own line, then the same per category, client and project. Under
// the numbers: entries waiting for a rate, and how the ECB rates stand. Online only: when the server can't be reached
// the view says so with Retry. Names that can't be loaded fall back to "Unknown client" / "Unknown project".
// Props are fixed by the contract (money/00-contract_spec.md).

import { useEffect, useState } from "react";
import { Link } from "react-router";
import { loadSettings, type Settings } from "../../api/settings";
import { clientLabel, listClients, withLinkedClients } from "../../clients/clients";
import { getRateStatus, getTotals } from "../../money/api";
import {
  categoryNames,
  isRangeChoice,
  moneyError,
  partyIds,
  RANGES,
  rangeFor,
  rateStatusText,
  totalsRows,
  waitingNote,
  type RangeChoice,
  type TotalsRow,
} from "../../money/reports";
import { formatEur } from "../../money/entries";
import { useCategories } from "../../money/store";
import { BOOK_LABELS, type RateStatus, type Totals } from "../../money/types";
import { listProjects } from "../../projects/projects";
import type { ViewProps } from "./props";
import { YearSummary } from "./YearSummary";

const OFFLINE = "Totals need the server";
// The range is a view setting, not part of the address (the contract's): kept for this app session, so coming
// Back from a client's page shows the same range
const RANGE_KEY = "spaternum.moneyTotalsRange";

function savedRange(): RangeChoice {
  try {
    const saved = sessionStorage.getItem(RANGE_KEY);
    return isRangeChoice(saved) ? saved : "month";
  } catch {
    return "month";
  }
}

/** Client and project names for the ids in the totals; failures leave names out (shown as "Unknown …"). */
async function loadNames(settings: Settings, totals: Totals) {
  const ids = partyIds(totals.books);
  const [clients, projects] = await Promise.all([
    ids.clients.length ? listClients(settings).then((active) => withLinkedClients(settings, active, ids.clients)).catch(() => []) : [],
    ids.projects.length ? listProjects(settings).catch(() => []) : [],
  ]);
  return {
    clients: Object.fromEntries(clients.map((c) => [c.id, clientLabel(c)])),
    projects: Object.fromEntries(projects.map((p) => [p.id, p.name])),
  };
}

export function TotalsView({ book, month }: ViewProps) {
  const settings = loadSettings();
  const categories = useCategories();
  const [range, setRange] = useState<RangeChoice>(savedRange);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [names, setNames] = useState<{ clients: Record<string, string>; projects: Record<string, string> }>({ clients: {}, projects: {} });
  const [rates, setRates] = useState<RateStatus | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { from, to } = rangeFor(range, month);

  useEffect(() => {
    let current = true;
    setError("");
    setTotals(null);
    if (!settings) {
      setError(OFFLINE);
      return;
    }
    getTotals(settings, { book, from, to }).then(
      (answer) => {
        if (!current) return;
        setTotals(answer);
        loadNames(settings, answer).then(
          (n) => current && setNames(n),
          () => undefined, // names are a nicety: "Unknown …" stays
        );
      },
      (e) => current && setError(moneyError(e, OFFLINE)),
    );
    getRateStatus(settings).then(
      (status) => current && setRates(status),
      () => current && setRates(null), // the totals' own error already says what's wrong
    );
    return () => {
      current = false;
    };
  }, [book, from, to, attempt]);

  function choose(choice: RangeChoice) {
    setRange(choice);
    try {
      sessionStorage.setItem(RANGE_KEY, choice);
    } catch {
      // storage refused: the choice still holds until the view closes
    }
  }

  const bookTotals = totals?.books.find((b) => b.book === book) ?? null;
  const view = bookTotals && categories ? totalsRows(bookTotals, { categories: categoryNames(categories), ...names }) : null;
  const nothing = view && view.byCategory.length + view.byClient.length + view.byProject.length === 0;
  const rateText = rates ? rateStatusText(rates) : "";

  return (
    <div className="money-report">
      <h2 className="money-report-title">
        Totals <span className="muted">· {BOOK_LABELS[book]}</span>
      </h2>
      <div className="money-ranges" role="group" aria-label="Range">
        {RANGES.map(([choice, label]) => (
          <button key={choice} className={choice === range ? "on" : ""} aria-pressed={choice === range} onClick={() => choose(choice)}>
            {label}
          </button>
        ))}
      </div>
      <p className="money-meta">{from && to ? `${from} – ${to}` : "Every entry"}</p>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!view && !error && <p className="muted">Loading…</p>}
      {totals && !bookTotals && !error && <p className="muted">No totals for {BOOK_LABELS[book]}.</p>}
      {view && (
        <>
          <dl className="money-sums">
            <div>
              <dt>Income</dt>
              <dd>{formatEur(view.incomeCents)}</dd>
            </div>
            <div>
              <dt>Expenses</dt>
              <dd>{formatEur(view.expenseCents)}</dd>
            </div>
            <div>
              <dt>Net</dt>
              <dd>{formatEur(view.netCents)}</dd>
            </div>
          </dl>
          <p className="money-meta">
            Transfers in {formatEur(view.transferInCents)} · out {formatEur(view.transferOutCents)}
          </p>
          {waitingNote(view.waiting) && <p className="money-meta">{waitingNote(view.waiting)}</p>}
          {rateText && <p className={rates?.last_error ? "money-meta error" : "money-meta"}>{rateText}</p>}
          {nothing && <p className="muted">No entries in this range.</p>}
          <SumList title="By category" rows={view.byCategory} />
          <SumList title="By client" rows={view.byClient} />
          <SumList title="By project" rows={view.byProject} />
        </>
      )}
      {range === "year" && <YearSummary book={book} year={Number(month.slice(0, 4))} />}
    </div>
  );
}

function SumList({ title, rows }: { title: string; rows: TotalsRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="money-list">
      <h3 className="panel-label">{title}</h3>
      <ul>
        {rows.map((r) => (
          <li key={r.id ?? "none"}>
            <div className="money-row-head">
              <span className="money-name">{r.href ? <Link to={r.href}>{r.label}</Link> : r.label}</span>
              <span className="money-amount">{formatEur(r.netCents)}</span>
            </div>
            <div className="money-meta">
              Income {formatEur(r.incomeCents)} · Expenses {formatEur(r.expenseCents)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
