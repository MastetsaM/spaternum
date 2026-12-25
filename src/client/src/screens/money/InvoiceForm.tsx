// One invoice: a new one (id "new") or an existing one (money/13-invoices_spec.md). Online only: nothing is kept on
// the device, so a failed save leaves the form as typed. A new one gets its own address once saved, where its PDF, paid
// date, income entry and archive appear. Every answer is the whole invoice and replaces the one on screen.
// Props are fixed by the contract (money/10-contract2_spec.md); onDone() leaves the form.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useBlocker } from "react-router";
import { ApiError } from "../../api/client";
import { loadSettings, type Settings } from "../../api/settings";
import { clientName, clientOptions } from "../../clients/clients";
import { logError } from "../../errors";
import {
  addInvoiceEntry,
  archiveInvoice,
  changeInvoice,
  createInvoice,
  getInvoice,
  markPaid,
  markUnpaid,
  putInvoicePdf,
} from "../../money/api";
import { longDay, categoryChoices, isDay, today } from "../../money/entries";
import {
  afterAnswer,
  callError,
  changeDate,
  changedFields,
  entryStaysBehind,
  formFromInvoice,
  invoiceFormChanged,
  newInvoice,
  toInvoice,
  validateInvoice,
  type InvoiceForm as Form,
} from "../../money/invoices";
import { useCategories } from "../../money/store";
import { BOOK_LABELS, BOOKS, type Book, type Invoice } from "../../money/types";
import { viewPath } from "../../money/view";
import { CurrencyField, Field, Frame, LeaveQuestion } from "./form";
import { InvoicePdf } from "./InvoicePdf";
import { INVOICES_OFFLINE, useClients } from "./InvoicesView";
import type { MoneyNavigate } from "./props";

export type InvoiceFormProps = {
  id: "new" | string;
  book: Book;
  month: string;
  navigate: MoneyNavigate;
  onDone: () => void;
};

const NOT_SAVED = "Invoices need the server — nothing was saved.";
const GONE = "This invoice isn't here any more. It may be on the Archive page.";

type Part = "fields" | "archive" | "pdf" | "paid" | "entry";

export function InvoiceForm({ id, book, month, navigate, onDone }: InvoiceFormProps) {
  const isNew = id === "new";
  const [saved, setSaved] = useState<Invoice | null>(null); // the invoice as the server last answered it
  const [form, setForm] = useState<Form | null>(() => (isNew ? newInvoice(book, new Date()) : null));
  const opened = useRef(form); // what a new form started with, to tell unsaved changes
  const [dueFollows, setDueFollows] = useState(isNew);
  const [touched, setTouched] = useState<Set<keyof Form>>(new Set());
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [gone, setGone] = useState(false); // the server answered 404
  const [problem, setProblem] = useState<{ part: Part; text: string } | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false); // a save that ends on another screen is running: typing would be lost
  const running = useRef(false); // at once, unlike `busy`: a second quick tap sends nothing
  const leaving = useRef(false);
  const alive = useRef(true);
  const clients = useClients(isNew ? [] : saved && [saved.client_id]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (isNew) return;
    let current = true;
    setLoadError("");
    const settings = loadSettings();
    if (!settings) {
      setLoadError(INVOICES_OFFLINE);
      return;
    }
    getInvoice(settings, id).then(
      (invoice) => {
        if (!current) return;
        setSaved(invoice);
        setForm(formFromInvoice(invoice));
      },
      (e) => {
        if (!current) return;
        if (isGone(e)) setGone(true);
        else setLoadError(callError(e, INVOICES_OFFLINE));
      },
    );
    return () => {
      current = false;
    };
  }, [id, isNew, attempt]);

  const start = saved ? formFromInvoice(saved) : opened.current;
  const dirty = !!form && !!start && invoiceFormChanged(form, start);
  // Leaving with unsaved changes, or while something is being sent, asks first (its failure would show nowhere);
  // Cancel, Archive and a finished save leave on purpose
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (dirty || running.current) && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
  );
  // Sent, and nothing unsaved: go on where leaving was asked. It failed: stay, its message is on screen
  useEffect(() => {
    if (blocker.state !== "blocked" || dirty || busy) return;
    if (problem || gone) blocker.reset();
    else blocker.proceed();
  }, [blocker, dirty, busy, problem, gone]);

  if (!form) {
    return (
      <Frame back="Invoices" onBack={onDone}>
        {gone ? (
          <p className="error">{GONE}</p>
        ) : loadError ? (
          <p className="error">
            {loadError} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </Frame>
    );
  }

  const errors = validateInvoice(form);
  const valid = Object.keys(errors).length === 0;
  const shown = (field: keyof Form) => (touched.has(field) ? errors[field] : undefined);
  const touch = (field: keyof Form) => setTouched((t) => new Set([...t, field]));

  function edit(next: Form, field: keyof Form) {
    setForm(next);
    setProblem(null);
    touch(field);
  }

  function leave() {
    if (leaving.current) return; // e.g. Cancel while a save finishes: once, or it goes back two screens
    leaving.current = true;
    onDone();
  }

  /** One call at a time. False when it wasn't sent, or failed: then the message is shown at `part`. */
  async function run<T>(
    part: Part,
    call: (settings: Settings) => Promise<T>,
    done: (answer: T) => void,
    lock = false,
  ): Promise<boolean> {
    const settings = loadSettings();
    if (running.current || !settings) return false;
    running.current = true;
    setBusy(true);
    setLocked(lock);
    setProblem(null);
    try {
      const answer = await call(settings);
      if (alive.current) done(answer);
      return true;
    } catch (e) {
      if (!alive.current) {
        logError(`money invoice: ${part} failed after leaving`, e);
        return false;
      }
      if (isGone(e)) setGone(true);
      else setProblem({ part, text: callError(e, NOT_SAVED) });
      // This screen was out of date (e.g. paid on another device): show the invoice as it is now
      if (saved && part !== "fields" && e instanceof ApiError && e.status === 409) await readAgain(settings, saved.id);
      return false;
    } finally {
      running.current = false;
      if (alive.current) {
        setBusy(false);
        setLocked(false);
      }
    }
  }

  async function readAgain(settings: Settings, invoiceId: string) {
    try {
      const invoice = await getInvoice(settings, invoiceId);
      if (alive.current) take(invoice);
    } catch (e) {
      if (alive.current && isGone(e)) setGone(true);
      else logError("money invoice: reading it again", e); // the call's own message is already shown
    }
  }

  /** An answer: the invoice on screen from now on. What was typed since the call was sent stays. */
  function take(invoice: Invoice) {
    const sent = form!;
    setSaved(invoice);
    setForm((now) => afterAnswer(now ?? sent, sent, invoice));
  }

  function save(thenLeave = false) {
    if (!form || !valid || gone) return;
    if (!saved) {
      const created = (invoice: Invoice) => {
        leaving.current = true;
        if (thenLeave) onDone();
        else navigate({ view: "invoice", id: invoice.id, book: invoice.book, month }, true);
      };
      void run("fields", (s) => createInvoice(s, toInvoice(form)), created, true);
      return;
    }
    const change = changedFields(form, saved);
    if (Object.keys(change).length === 0) {
      setForm(formFromInvoice(saved)); // only written differently, e.g. "1200" for 1200.00
      if (thenLeave) leave();
      return;
    }
    void run("fields", (s) => changeInvoice(s, saved.id, change), thenLeave ? leave : take, thenLeave);
  }

  const options = clientOptions(saved?.client_id, clients.list ?? []);
  if (form.client_id && !options.some((o) => o.id === form.client_id)) {
    options.push({ id: form.client_id, label: clientName(form.client_id, clients.list) });
  }
  const off = busy || dirty || gone;
  const problemAt = (part: Part) => (problem?.part === part ? problem.text : "");

  return (
    // ← asks first when there are unsaved changes (the Back blocker); Cancel discards on purpose
    <Frame back="Invoices" onBack={onDone}>
      <form
        className="money-form"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(new Set(Object.keys(errors) as (keyof Form)[]));
          save();
        }}
      >
        <h2>{isNew ? "New invoice" : "Invoice"}</h2>
        {gone && <p className="error">{GONE}</p>}

        <fieldset className="money-fields" disabled={locked}>
          <Field label="Number" error={shown("number")}>
            <input
              autoComplete="off"
              autoFocus={isNew}
              value={form.number}
              placeholder="FT 2026/12"
              onChange={(e) => edit({ ...form, number: e.target.value }, "number")}
            />
          </Field>

          <Field label="Client" error={shown("client_id")}>
            <select value={form.client_id} onChange={(e) => edit({ ...form, client_id: e.target.value }, "client_id")}>
              {!form.client_id && <option value="">{clients.list || clients.error ? "Pick a client" : "Loading…"}</option>}
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          {clients.error && (
            <p className="error money-hint">
              {isNew && `${INVOICES_OFFLINE}. `}Clients couldn't be loaded{" "}
              <button type="button" onClick={clients.retry}>
                Retry
              </button>
            </p>
          )}

          <Field label="Amount" error={shown("amount")}>
            <input
              inputMode="decimal"
              autoComplete="off"
              value={form.amount}
              placeholder="0.00"
              onChange={(e) => {
                setForm({ ...form, amount: e.target.value });
                setProblem(null);
              }}
              onBlur={() => touch("amount")}
            />
          </Field>

          {/* It keeps "Other…" itself: a new one when the saved currency changes */}
          <CurrencyField
            key={saved?.currency}
            value={form.currency}
            lastForeign={null}
            error={shown("currency")}
            onChange={(currency) => edit({ ...form, currency }, "currency")}
          />

          <div className="money-books-row">
            <Field label="Date" error={shown("occurred_on")}>
              <input
                type="date"
                value={form.occurred_on}
                onChange={(e) => edit(changeDate(form, e.target.value, dueFollows), "occurred_on")}
              />
            </Field>
            <Field label="Due" error={shown("due_on") ?? (touched.has("occurred_on") ? errors.due_on : undefined)}>
              <input
                type="date"
                value={form.due_on}
                onChange={(e) => {
                  setDueFollows(false);
                  edit({ ...form, due_on: e.target.value }, "due_on");
                }}
              />
            </Field>
          </div>

          <Field label="Book">
            <select value={form.book} onChange={(e) => edit({ ...form, book: e.target.value as Book }, "book")}>
              {BOOKS.map((b) => (
                <option key={b} value={b}>
                  {BOOK_LABELS[b]}
                </option>
              ))}
            </select>
          </Field>
        </fieldset>

        {saved && entryStaysBehind(form, saved) && (
          <p className="muted money-hint">The income entry isn't changed. Open it to correct it.</p>
        )}
        {problemAt("fields") && <p className="error">{problemAt("fields")}</p>}

        <div className="money-form-buttons">
          <button type="submit" className="primary" disabled={!valid || !dirty || busy || gone}>
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              if (leaving.current) return;
              leaving.current = !running.current; // while something is being sent, the question decides
              onDone();
            }}
          >
            Cancel
          </button>
          {saved && !confirmArchive && (
            <button type="button" className="money-archive" disabled={off} onClick={() => setConfirmArchive(true)}>
              Archive
            </button>
          )}
        </div>
        {saved && confirmArchive && (
          <div className="money-confirm">
            <p>
              Archive this invoice? Restore it from the Archive page.
              {saved.entry_id && " Its income entry stays."}
            </p>
            <div className="money-form-buttons">
              <button
                type="button"
                className="danger"
                disabled={off}
                onClick={() => void run("archive", (s) => archiveInvoice(s, saved.id), leave)}
              >
                Archive
              </button>
              <button type="button" onClick={() => setConfirmArchive(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {problemAt("archive") && <p className="error">{problemAt("archive")}</p>}
      </form>

      {saved && (
        <div className="money-form">
          {dirty && !gone && <p className="muted money-hint">Save your changes first</p>}
          <InvoicePdf
            invoice={saved}
            off={off}
            problem={problemAt("pdf")}
            send={(file) => run("pdf", (s) => putInvoicePdf(s, saved.id, file), take)}
          />
          <Paid
            invoice={saved}
            off={off}
            problem={problemAt("paid")}
            onPaid={(day) => void run("paid", (s) => markPaid(s, saved.id, day), take)}
            onUnpaid={() => void run("paid", (s) => markUnpaid(s, saved.id), take)}
          />
          <IncomeEntry
            invoice={saved}
            off={off}
            problem={problemAt("entry")}
            onAdd={(categoryId) => void run("entry", (s) => addInvoiceEntry(s, saved.id, categoryId), take)}
          />
        </div>
      )}

      <LeaveQuestion
        blocker={blocker}
        sending={busy && !dirty}
        canSave={valid && !gone && !busy}
        onSave={() => save(true)}
        onDiscard={() => {
          leaving.current = true;
        }}
      />
    </Frame>
  );
}

const isGone = (e: unknown) => e instanceof ApiError && e.status === 404;

function PartFrame({ title, problem, children }: { title: string; problem: string; children: ReactNode }) {
  return (
    <section className="money-invoice-part">
      <h3 className="panel-label">{title}</h3>
      {children}
      {problem && <p className="error">{problem}</p>}
    </section>
  );
}

type PaidProps = {
  invoice: Invoice;
  off: boolean;
  problem: string;
  onPaid: (day: string) => void;
  onUnpaid: () => void;
};

function Paid({ invoice, off, problem, onPaid, onUnpaid }: PaidProps) {
  const [day, setDay] = useState(() => today(new Date()));
  return (
    <PartFrame title="Paid" problem={problem}>
      {invoice.paid_on ? (
        <div className="money-invoice-line">
          <span>Paid on {longDay(invoice.paid_on)}</span>
          <button type="button" disabled={off} onClick={onUnpaid}>
            Mark unpaid
          </button>
        </div>
      ) : (
        <div className="money-invoice-line">
          <input type="date" aria-label="Paid on" disabled={off} value={day} onChange={(e) => setDay(e.target.value)} />
          <button type="button" disabled={off || !isDay(day)} onClick={() => onPaid(day)}>
            Mark paid
          </button>
        </div>
      )}
    </PartFrame>
  );
}

type IncomeEntryProps = { invoice: Invoice; off: boolean; problem: string; onAdd: (categoryId: string) => void };

/** The entry is a step of its own after marking paid. One per invoice, ever: an archived one is restored, not made again. */
function IncomeEntry({ invoice, off, problem, onAdd }: IncomeEntryProps) {
  const categories = useCategories();
  const [picked, setPicked] = useState("");
  if (!invoice.entry_id && !invoice.paid_on) return null;
  const choices = categoryChoices(categories ?? [], invoice.book, null);
  const category = choices.some((c) => c.id === picked) ? picked : ""; // the invoice's book may have changed since
  const month = (invoice.paid_on ?? invoice.occurred_on).slice(0, 7);

  return (
    <PartFrame title="Income entry" problem={problem}>
      {invoice.entry_id && invoice.entry_archived && (
        <p>
          Its income entry is archived · <Link to="/archive?type=entry">Archive</Link>
        </p>
      )}
      {invoice.entry_id && !invoice.entry_archived && (
        <p>
          Income entry added ·{" "}
          <Link to={viewPath({ view: "entry", id: invoice.entry_id, book: invoice.book, month })}>Open entry</Link>
        </p>
      )}
      {!invoice.entry_id && (
        <div className="money-invoice-line">
          <select aria-label="Category" disabled={off} value={category} onChange={(e) => setPicked(e.target.value)}>
            <option value="">{choices.length ? "Pick a category" : "No categories on this device yet"}</option>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button type="button" disabled={off || !category} onClick={() => onAdd(category)}>
            Add income entry
          </button>
        </div>
      )}
    </PartFrame>
  );
}
