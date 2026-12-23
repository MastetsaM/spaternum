// The quick entry form: a new entry (id "new") or an existing one (money/02-entries_spec.md). It writes to the local
// database only, so it works offline; sync takes the entry to the server later. Nothing invalid is ever written.
// Props are fixed by the contract (money/00-contract_spec.md); onDone() leaves the form (saved or cancelled).

import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBlocker } from "react-router";
import { loadSettings } from "../../api/settings";
import { logError } from "../../errors";
import {
  categoryChoices,
  categoryLabel,
  changeBook,
  changeKind,
  currencyOptions,
  ecbHint,
  formChanged,
  formFromEntry,
  newEntry,
  preselectCategory,
  readLastUsed,
  rememberUsed,
  showsRecalc,
  toDocument,
  validateEntry,
  type EntryForm as Form,
  type FormField,
  type LastUsed,
} from "../../money/entries";
import { getRateStatus } from "../../money/api";
import { linkedName, loadPickers, projectChoices, savedLabel, type Pickers } from "../../money/pickers";
import { archiveEntry, putEntry, useCategories, useEntries } from "../../money/store";
import { BOOK_LABELS, BOOKS, KIND_LABELS, type Book, type Kind } from "../../money/types";
import { serverNow } from "../../sync/clock";
import type { MoneyEntry } from "../../sync/db";
import { useStatus } from "../../sync/status";

export type EntryFormProps = { id: "new" | string; book: Book; month: string; onDone: () => void };

const LAST_USED_KEY = "money.lastUsed";
const FORM_KINDS: Kind[] = ["expense", "income", "transfer"]; // Expense first: the usual case
const OTHER = "__other__";

function loadLastUsed(): LastUsed {
  try {
    return readLastUsed(localStorage.getItem(LAST_USED_KEY));
  } catch {
    return readLastUsed(null);
  }
}

export function EntryForm({ id, book, month, onDone }: EntryFormProps) {
  const entries = useEntries();
  const categories = useCategories();
  const isNew = id === "new";
  const existing = useMemo(() => (isNew ? null : (entries?.find((e) => e.id === id) ?? null)), [entries, id, isNew]);

  const [form, setForm] = useState<Form | null>(null);
  const opened = useRef<Form | null>(null); // what the form showed when opened, to tell unsaved changes
  const original = useRef<MoneyEntry | null>(null); // the entry as it was opened (null for a new one)
  const [touched, setTouched] = useState<Set<FormField>>(new Set());
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [otherCurrency, setOtherCurrency] = useState(false);
  const leaving = useRef(false);
  const lastUsed = useMemo(loadLastUsed, []);

  // Fill the form once, when what it needs has loaded; later database changes don't overwrite typing
  useEffect(() => {
    if (form || entries === null || categories === null) return;
    if (!isNew && !existing) return; // shown as "not on this device" below
    const start = existing
      ? formFromEntry(existing)
      : newEntry(
          { book, month, category_id: preselectCategory(lastUsed, book, categories), currency: "EUR" },
          new Date(),
          crypto.randomUUID(),
        );
    opened.current = start;
    original.current = existing;
    setOtherCurrency(!currencyOptions(lastUsed.currency).includes(start.currency));
    setForm(start);
  }, [entries, categories, existing, form, isNew, book, month, lastUsed]);

  const dirty = !!form && !!opened.current && formChanged(form, opened.current);
  // Leaving with unsaved changes (Back, another screen) asks first; Save, Cancel and Archive leave on purpose
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
  );

  const pickers = usePickers();
  const linked = useLinkedNames(form, pickers);
  const rateHint = useEcbHint(original.current);

  if (entries === null || categories === null) return <p className="muted">Loading…</p>;
  if (!form && (isNew || existing)) return <p className="muted">Loading…</p>;
  if (!form) {
    return (
      <Frame onBack={leave}>
        <p className="muted">This entry isn't on this device. It may have been archived — see the Archive page.</p>
      </Frame>
    );
  }
  // Archived on another device while open: the fields stay visible (nothing typed disappears) but can't be saved
  const gone = !isNew && !existing && !leaving.current;

  const keepCategory = original.current?.category_id ?? null;
  const errors = validateEntry(form, categories, keepCategory);
  const valid = Object.keys(errors).length === 0;
  const shown = (field: FormField) => (touched.has(field) ? errors[field] : undefined);
  const categoryFor = (b: Book) => preselectCategory(lastUsed, b, categories);

  function edit(next: Form, ...fields: FormField[]) {
    setForm(next);
    setProblem("");
    if (fields.length) setTouched((t) => new Set([...t, ...fields]));
  }

  function leave() {
    leaving.current = true;
    onDone();
  }

  async function save() {
    if (!form || !valid || saving || gone) return;
    setSaving(true);
    setProblem("");
    try {
      // The newest copy on the device gives created_at and the server's euro value (kept if nothing it depends on changed)
      const doc = toDocument(form, existing ?? original.current, serverNow());
      await putEntry(doc);
      try {
        localStorage.setItem(LAST_USED_KEY, JSON.stringify(rememberUsed(lastUsed, doc)));
      } catch (e) {
        logError("money entry: remembering the last category", e); // only a convenience: the entry is saved
      }
      leave();
    } catch (e) {
      setProblem(`Couldn't save on this device: ${e instanceof Error ? e.message : String(e)}`);
      setSaving(false);
    }
  }

  async function archive() {
    if (!form || saving) return;
    setSaving(true);
    try {
      await archiveEntry(form.id);
      leave();
    } catch (e) {
      setProblem(`Couldn't archive on this device: ${e instanceof Error ? e.message : String(e)}`);
      setSaving(false);
    }
  }

  const transfer = form.kind === "transfer";
  const currencies = currencyOptions(lastUsed.currency, form.currency);
  const cats = categoryChoices(categories, form.book, keepCategory);
  const projects = projectChoices(pickers?.projects ?? [], form.client_id);
  const noLists = pickers?.source === "none";
  const recalc = showsRecalc(original.current, form);

  return (
    // ← asks first when there are unsaved changes (the Back blocker); Cancel discards on purpose
    <Frame onBack={onDone}>
      <form
        className="money-form"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(new Set(Object.keys(errors) as FormField[]));
          void save();
        }}
      >
        <h2>{isNew ? "New entry" : "Entry"}</h2>
        {gone && (
          <p className="error">
            This entry was archived on another device, so it can't be changed here. Restore it from the Archive page first.
          </p>
        )}

        <Field label="Amount" error={shown("amount")}>
          <input
            inputMode="decimal"
            autoComplete="off"
            autoFocus={isNew}
            value={form.amount}
            placeholder="0.00"
            onChange={(e) => edit({ ...form, amount: e.target.value })}
            onBlur={() => setTouched((t) => new Set([...t, "amount"]))}
          />
          {recalc && <span className="muted money-hint">The euro value will be recalculated</span>}
        </Field>

        <div className="money-kinds" role="group" aria-label="Kind">
          {FORM_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className={k === form.kind ? "on" : ""}
              aria-pressed={k === form.kind}
              onClick={() => edit(changeKind(form, k, categoryFor), "kind")}
            >
              {KIND_LABELS[k]}
            </button>
          ))}
        </div>

        {!transfer && (
          <Field label="Category" error={shown("category_id")}>
            <select
              value={form.category_id ?? ""}
              onChange={(e) => edit({ ...form, category_id: e.target.value || null }, "category_id")}
            >
              <option value="">{cats.length ? "Pick a category" : "No categories on this device yet"}</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {categoryLabel(c)}
                </option>
              ))}
              {form.category_id && !cats.some((c) => c.id === form.category_id) && (
                <option value={form.category_id}>Category (not on this device)</option>
              )}
            </select>
          </Field>
        )}

        <Field label="Currency" error={shown("currency")}>
          <div className="money-currency">
            <select
              value={otherCurrency ? OTHER : form.currency}
              onChange={(e) => {
                if (e.target.value === OTHER) {
                  setOtherCurrency(true);
                  edit({ ...form, currency: "" }, "currency");
                } else {
                  setOtherCurrency(false);
                  edit({ ...form, currency: e.target.value }, "currency");
                }
              }}
            >
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value={OTHER}>Other…</option>
            </select>
            {otherCurrency && (
              <input
                aria-label="Currency code"
                placeholder="e.g. AOA"
                maxLength={3}
                autoCapitalize="characters"
                value={form.currency}
                onChange={(e) => edit({ ...form, currency: e.target.value.toUpperCase().trim() }, "currency")}
              />
            )}
          </div>
          {rateHint && form.currency === original.current?.currency && <span className="muted money-hint">{rateHint}</span>}
        </Field>

        <Field label="Date" error={shown("occurred_on")}>
          <input
            type="date"
            value={form.occurred_on}
            onChange={(e) => edit({ ...form, occurred_on: e.target.value }, "occurred_on")}
          />
        </Field>

        <div className="money-books-row">
          <Field label={transfer ? "From" : "Book"}>
            <select value={form.book} onChange={(e) => edit(changeBook(form, e.target.value as Book, categoryFor), "category_id")}>
              {BOOKS.map((b) => (
                <option key={b} value={b}>
                  {BOOK_LABELS[b]}
                </option>
              ))}
            </select>
          </Field>
          {transfer && (
            <Field label="To" error={shown("to_book") ?? errors.to_book}>
              <select
                value={form.to_book ?? ""}
                onChange={(e) => edit({ ...form, to_book: (e.target.value || null) as Book | null }, "to_book")}
              >
                {BOOKS.map((b) => (
                  <option key={b} value={b}>
                    {BOOK_LABELS[b]}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>

        <Field label="Note" error={shown("note") ?? errors.note}>
          <textarea value={form.note} rows={3} onChange={(e) => edit({ ...form, note: e.target.value }, "note")} />
        </Field>

        {!transfer && (
          <>
            <Field label="Client">
              <select
                value={form.client_id ?? ""}
                disabled={noLists && !form.client_id}
                onChange={(e) => edit({ ...form, client_id: e.target.value || null }, "client_id")}
              >
                <option value="">{noLists ? "Needs the server once" : "No client"}</option>
                {pickers?.clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {form.client_id && !pickers?.clients.some((c) => c.id === form.client_id) && (
                  <option value={form.client_id}>{linked.client ?? "…"}</option>
                )}
              </select>
            </Field>
            <Field label="Project">
              <select
                value={form.project_id ?? ""}
                disabled={noLists && !form.project_id}
                onChange={(e) => {
                  const project = pickers?.projects.find((p) => p.id === e.target.value);
                  // Picking a project of a client fills the client when none is picked yet
                  const client_id = form.client_id ?? project?.client_id ?? null;
                  edit({ ...form, project_id: e.target.value || null, client_id }, "project_id");
                }}
              >
                <option value="">{noLists ? "Needs the server once" : "No project"}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                {form.project_id && !pickers?.projects.some((p) => p.id === form.project_id) && (
                  <option value={form.project_id}>{linked.project ?? "…"}</option>
                )}
              </select>
            </Field>
            {pickers?.source === "saved" && pickers.savedAt && <p className="muted money-hint">{savedLabel(pickers.savedAt)}</p>}
            {pickers?.problem && <p className="error money-hint">{pickers.problem}</p>}
          </>
        )}

        {problem && <p className="error">{problem}</p>}

        <div className="money-form-buttons">
          <button type="submit" className="primary" disabled={!valid || saving || gone}>
            Save
          </button>
          <button type="button" onClick={leave}>
            Cancel
          </button>
          {!isNew && !gone && !confirmArchive && (
            <button type="button" className="money-archive" onClick={() => setConfirmArchive(true)}>
              Archive
            </button>
          )}
        </div>
        {confirmArchive && (
          <div className="money-confirm">
            <p>Archive this entry? Restore it from the Archive page.</p>
            <div className="money-form-buttons">
              <button type="button" className="danger" disabled={saving} onClick={() => void archive()}>
                Archive
              </button>
              <button type="button" onClick={() => setConfirmArchive(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </form>

      {blocker.state === "blocked" && (
        <div className="money-confirm money-leave" role="alert">
          <p>Unsaved changes</p>
          <div className="money-form-buttons">
            {valid && !gone && (
              <button
                type="button"
                className="primary"
                onClick={() => {
                  blocker.reset();
                  void save();
                }}
              >
                Save
              </button>
            )}
            <button
              type="button"
              className="danger"
              onClick={() => {
                leaving.current = true;
                blocker.proceed();
              }}
            >
              Discard
            </button>
            <button type="button" onClick={() => blocker.reset()}>
              Keep editing
            </button>
          </div>
        </div>
      )}
    </Frame>
  );
}

function Frame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <div className="money-form-frame">
      <button type="button" className="money-back" onClick={onBack}>
        <ArrowLeft size={16} /> Entries
      </button>
      {children}
    </div>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="money-field">
      <span>{label}</span>
      {children}
      {error && <span className="error money-hint">{error}</span>}
    </label>
  );
}

/** The client and project lists: from the server when it answers, else the last saved. */
function usePickers(): Pickers | null {
  const [pickers, setPickers] = useState<Pickers | null>(null);
  useEffect(() => {
    let closed = false;
    const settings = loadSettings();
    if (!settings) {
      setPickers({ clients: [], projects: [], source: "none", savedAt: null, problem: null });
      return;
    }
    loadPickers(settings)
      .then((got) => !closed && setPickers(got))
      .catch((e) => {
        logError("money entry: client and project lists", e);
        if (!closed) setPickers({ clients: [], projects: [], source: "none", savedAt: null, problem: String(e) });
      });
    return () => {
      closed = true;
    };
  }, []);
  return pickers;
}

/** Names of a linked client or project not in the lists (archived): asked from the server, else "not on this device". */
function useLinkedNames(form: Form | null, pickers: Pickers | null): { client?: string; project?: string } {
  const [names, setNames] = useState<{ client?: string; project?: string }>({});
  const clientId = form?.client_id ?? null;
  const projectId = form?.project_id ?? null;
  const missingClient = !!pickers && !!clientId && !pickers.clients.some((c) => c.id === clientId);
  const missingProject = !!pickers && !!projectId && !pickers.projects.some((p) => p.id === projectId);
  useEffect(() => {
    let closed = false;
    const settings = loadSettings();
    if (!settings) return;
    if (missingClient && clientId) {
      linkedName(settings, "client", clientId)
        .then((client) => !closed && setNames((n) => ({ ...n, client })))
        .catch((e) => logError("money entry: linked client", e));
    }
    if (missingProject && projectId) {
      linkedName(settings, "project", projectId)
        .then((project) => !closed && setNames((n) => ({ ...n, project })))
        .catch((e) => logError("money entry: linked project", e));
    }
    return () => {
      closed = true;
    };
  }, [clientId, projectId, missingClient, missingProject]);
  return names;
}

/** "The ECB doesn't publish this currency", for a waiting entry in such a currency; online only. */
function useEcbHint(entry: MoneyEntry | null): string | null {
  const { online } = useStatus();
  const [latestDay, setLatestDay] = useState<string | null>(null);
  const asks = !!entry && ecbHint(entry, "9999-12-31") !== null; // would the hint apply once the ECB has later days?
  useEffect(() => {
    if (!asks || !online) return;
    const settings = loadSettings();
    if (!settings) return;
    let closed = false;
    getRateStatus(settings)
      .then((status) => !closed && setLatestDay(status.latest_day ?? null))
      .catch(() => {}); // a hint only: without the server it simply isn't shown (spec: online only)
    return () => {
      closed = true;
    };
  }, [asks, online]);
  return entry && online ? ecbHint(entry, latestDay) : null;
}
