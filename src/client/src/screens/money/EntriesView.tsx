// The month's entries of the book (both books for a transfer), with the month's sums (money/02-entries_spec.md).
// Everything comes from the local database, so it works offline; the euro values arrive from the server.
// Props are fixed by the contract (money/00-contract_spec.md).

import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { loadSettings } from "../../api/settings";
import { logError } from "../../errors";
import {
  entriesFor,
  entryTitle,
  eurValue,
  firstLine,
  formatCents,
  formatEur,
  longMonth,
  monthSums,
  shortDay,
  side,
} from "../../money/entries";
import { loadPickers, readSaved, type PickerClient, type PickerProject } from "../../money/pickers";
import { useCategories, useEntries } from "../../money/store";
import { BOOK_LABELS } from "../../money/types";
import type { ViewProps } from "./props";

type Names = { clients: PickerClient[]; projects: PickerProject[] };

export function EntriesView({ book, month, navigate }: ViewProps) {
  const entries = useEntries();
  const categories = useCategories();
  const names = useNames();
  const rows = useMemo(() => (entries ? entriesFor(entries, book, month) : []), [entries, book, month]);
  const sums = useMemo(() => monthSums(entries ?? [], book, month), [entries, book, month]);
  const open = (id: string) => navigate({ view: "entry", id, book, month });

  return (
    <div className="money-entries">
      <div className="money-entries-bar">
        <h2>
          {longMonth(month)} · {BOOK_LABELS[book]}
        </h2>
        <button className="primary pc-only-money" onClick={() => open("new")}>
          <Plus size={16} /> Entry
        </button>
      </div>

      {entries === null || categories === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">No entries in {longMonth(month)}.</p>
      ) : (
        <ul className="money-list">
          {rows.map((entry) => {
            const direction = side(entry, book);
            const eur = eurValue(entry);
            const meta = [shortDay(entry.occurred_on), firstLine(entry.note), partyName(entry, names)].filter(Boolean);
            return (
              <li key={entry.id}>
                <button className="money-row" onClick={() => open(entry.id)}>
                  <span className="money-row-main">
                    <span className="money-row-title">{entryTitle(entry, book, categories)}</span>
                    <span className="money-row-meta">{meta.join(" · ")}</span>
                  </span>
                  <span className={`money-row-amount money-${direction}`}>
                    <span>
                      {direction === "in" ? "+" : "−"}
                      {formatCents(entry.amount_cents, entry.currency)}
                    </span>
                    {entry.currency !== "EUR" && (
                      <span className={`money-row-eur ${eur === null ? "pending" : ""}`}>
                        {eur === null ? "rate pending" : formatEur(eur)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {entries !== null && (
        <p className="money-sums">
          In {formatEur(sums.in_eur)} · Out {formatEur(sums.out_eur)}
          {sums.waiting > 0 && <span className="muted"> · {sums.waiting} waiting for a rate</span>}
        </p>
      )}

      <button className="primary money-fab" aria-label="New entry" title="New entry" onClick={() => open("new")}>
        <Plus size={22} />
      </button>
    </div>
  );
}

/** Client and project names for the rows: the saved lists at once, then the server's when it answers. */
function useNames(): Names {
  const [names, setNames] = useState<Names>(() => readSaved(localStorage) ?? { clients: [], projects: [] });
  useEffect(() => {
    let closed = false;
    const settings = loadSettings();
    if (!settings) return;
    loadPickers(settings)
      .then((got) => !closed && got.source !== "none" && setNames(got))
      .catch((e) => logError("money entries: client and project names", e));
    return () => {
      closed = true;
    };
  }, []);
  return names;
}

/** "Acme / Site", "Acme" or "Site"; an id not in the lists shows nothing here (the form says more). */
function partyName(entry: { client_id?: string | null; project_id?: string | null }, names: Names): string {
  const client = names.clients.find((c) => c.id === entry.client_id)?.name;
  const project = names.projects.find((p) => p.id === entry.project_id)?.name;
  return [client, project].filter(Boolean).join(" / ");
}
