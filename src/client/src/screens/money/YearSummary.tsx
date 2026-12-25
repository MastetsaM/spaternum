// The year's invoices and the CSV export, under Totals when the range is "This year" (money/13-invoices_spec.md).
// Online only, with its own error and Retry: when only this part fails, the totals above stay.
// Props are fixed by the contract (money/10-contract2_spec.md).

import { useEffect, useRef, useState } from "react";
import { loadSettings } from "../../api/settings";
import { getCsv, getInvoiceTotals } from "../../money/api";
import { formatEur } from "../../money/entries";
import { callError, csvName, invoicesWaitingNote } from "../../money/invoices";
import { rangeFor } from "../../money/reports";
import { saveCsv } from "../../money/saveFile";
import type { Book, CsvFile, InvoiceTotals } from "../../money/types";
import { INVOICES_OFFLINE } from "./InvoicesView";

export type YearSummaryProps = { book: Book; year: number };

const FILES: [CsvFile, string][] = [
  ["summary", "Summary"],
  ["entries", "Entries"],
  ["invoices", "Invoices"],
];

export function YearSummary({ book, year }: YearSummaryProps) {
  const [totals, setTotals] = useState<InvoiceTotals | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setTotals(null);
    setError("");
    const settings = loadSettings();
    if (!settings) {
      setError(INVOICES_OFFLINE);
      return;
    }
    const { from, to } = rangeFor("year", `${String(year).padStart(4, "0")}-01`);
    getInvoiceTotals(settings, { book, from, to }).then(
      (answer) => current && setTotals(answer),
      (e) => current && setError(callError(e, INVOICES_OFFLINE)),
    );
    return () => {
      current = false;
    };
  }, [book, year, attempt]);

  return (
    <section className="money-year">
      <h3 className="panel-label">Invoices in {year}</h3>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!totals && !error && <p className="muted">Loading…</p>}
      {totals && (
        <>
          <p>
            Paid {formatEur(totals.paid_cents)} ({totals.paid_count}) · Unpaid {formatEur(totals.unpaid_cents)} (
            {totals.unpaid_count})
          </p>
          {totals.waiting > 0 && <p className="money-meta">{invoicesWaitingNote(totals.waiting)}</p>}
          <p className="money-meta">Invoices aren't added to income; their entries are.</p>
        </>
      )}
      <ExportCsv key={`${book} ${year}`} book={book} year={year} />
    </section>
  );
}

/** One button per file: fetched, then saved where the system's dialog says. A failed one is tapped again. */
function ExportCsv({ book, year }: YearSummaryProps) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // at once, unlike `busy`: a second quick tap opens no second dialog
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function save(file: CsvFile) {
    const settings = loadSettings();
    if (running.current || !settings) return;
    running.current = true;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const bytes = await getCsv(settings, file, book, year).catch((e) => {
        throw new Error(callError(e, "The export needs the server"));
      });
      setSaved(await saveCsv(csvName(file, book, year), bytes));
    } catch (e) {
      setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
    running.current = false;
    setBusy(false);
  }

  return (
    <>
      <h3 className="panel-label">Export CSV</h3>
      <div className="money-ranges">
        {FILES.map(([file, label]) => (
          <button key={file} disabled={busy} onClick={() => void save(file)}>
            {label}
          </button>
        ))}
      </div>
      {saved && <p className="money-meta">Saved.</p>}
      {error && <p className="error">{error}</p>}
    </>
  );
}
