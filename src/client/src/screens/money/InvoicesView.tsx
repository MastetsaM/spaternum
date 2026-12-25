// The invoices list (money/13-invoices_spec.md): unpaid ones of every year, then the paid ones of the year shown.
// Online only: read when the view opens. Props are fixed by the contract (money/10-contract2_spec.md).

import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { loadSettings } from "../../api/settings";
import { clientName, listClients, withLinkedClients, type Client } from "../../clients/clients";
import { getInvoices } from "../../money/api";
import { eurValue, formatCents, formatEur, today } from "../../money/entries";
import { callError, invoiceGroups, invoiceStatus, statusText } from "../../money/invoices";
import { BOOK_LABELS, type Invoice } from "../../money/types";
import type { ViewProps } from "./props";

export const INVOICES_OFFLINE = "Invoices need the server";

export function InvoicesView({ book, month, navigate }: ViewProps) {
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const clients = useClients(invoices && invoices.map((i) => i.client_id));

  useEffect(() => {
    let current = true;
    setInvoices(null);
    setError("");
    const settings = loadSettings();
    if (!settings) {
      setError(INVOICES_OFFLINE);
      return;
    }
    getInvoices(settings, book).then(
      (list) => current && setInvoices(list),
      (e) => current && setError(callError(e, INVOICES_OFFLINE)),
    );
    return () => {
      current = false;
    };
  }, [book, attempt]);

  const year = month.slice(0, 4);
  const day = today(new Date());
  const groups = invoiceGroups(invoices ?? [], Number(year), day);
  const open = (id: string) => navigate({ view: "invoice", id, book, month });

  const list = (title: string, rows: Invoice[]) =>
    rows.length > 0 && (
      <section>
        <h3 className="panel-label">{title}</h3>
        <ul className="money-list money-invoice-list">
          {rows.map((invoice) => {
            const eur = eurValue(invoice);
            const overdue = invoiceStatus(invoice, day) === "overdue";
            return (
              <li key={invoice.id}>
                <button className="money-row" onClick={() => open(invoice.id)}>
                  <span className="money-row-main">
                    <span className="money-row-title">
                      {invoice.number} · {clientName(invoice.client_id, clients.list)}
                    </span>
                    <span className="money-row-meta">
                      <span className={overdue ? "error" : ""}>{statusText(invoice, day)}</span>
                      {!invoice.pdf_id && " · no PDF"}
                    </span>
                  </span>
                  <span className="money-row-amount">
                    <span>{formatCents(invoice.amount_cents, invoice.currency)}</span>
                    {invoice.currency !== "EUR" && (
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
      </section>
    );

  return (
    <div className="money-entries money-invoices">
      <div className="money-entries-bar">
        <h2>Invoices · {BOOK_LABELS[book]}</h2>
        <button className="primary pc-only-money" onClick={() => open("new")}>
          <Plus size={16} /> Invoice
        </button>
      </div>

      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!invoices && !error && <p className="muted">Loading…</p>}
      {clients.error && (
        <p className="error">
          Clients couldn't be loaded <button onClick={clients.retry}>Retry</button>
        </p>
      )}
      {invoices?.length === 0 && <p className="muted">No invoices in {BOOK_LABELS[book]} yet.</p>}
      {invoices && invoices.length > 0 && groups.unpaid.length + groups.paid.length === 0 && (
        <p className="muted">Nothing unpaid, and nothing paid in {year}.</p>
      )}
      {list("Unpaid", groups.unpaid)}
      {list(`Paid in ${year}`, groups.paid)}

      <button className="primary money-fab" aria-label="New invoice" title="New invoice" onClick={() => open("new")}>
        <Plus size={22} />
      </button>
    </div>
  );
}

/** The active clients plus the linked ones that are archived; `linked` is null while it isn't known yet. */
export function useClients(linked: string[] | null): { list: Client[] | null; error: boolean; retry: () => void } {
  const [list, setList] = useState<Client[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ids = linked && [...new Set(linked)].sort().join(" ");

  useEffect(() => {
    const settings = loadSettings();
    if (ids === null || !settings) return;
    let current = true;
    setError(false);
    listClients(settings)
      .then((active) => withLinkedClients(settings, active, ids.split(" ")))
      .then(
        (clients) => current && setList(clients),
        () => current && setError(true),
      );
    return () => {
      current = false;
    };
  }, [ids, attempt]);

  return { list, error, retry: () => setAttempt((n) => n + 1) };
}
