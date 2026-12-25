// One subscription: a new one (id "new") or an existing one (money/12-subscriptions_spec.md). It works like the entry
// form (EntryForm.tsx): local database only, nothing invalid is written. Props are fixed by the contract
// (money/10-contract2_spec.md); onDone() leaves the form (saved or cancelled).

import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { archiveSubscription, putSubscription, useSubscriptions } from "../../money/store";
import {
  formFromSubscription,
  newSubscription,
  periodChoices,
  periodLabel,
  subscriptionChanged,
  toSubscription,
  validateSubscription,
  type SubscriptionField,
  type SubscriptionForm as Form,
} from "../../money/subscriptions";
import { BOOK_LABELS, BOOKS, type Book } from "../../money/types";
import { serverNow } from "../../sync/clock";
import type { MoneySubscription } from "../../sync/db";
import { CurrencyField, Field, Frame, LeaveQuestion } from "./form";

export type SubscriptionFormProps = { id: "new" | string; book: Book; onDone: () => void };

const FIELDS: SubscriptionField[] = ["name", "amount", "currency", "renews_on"];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** "every 3 months" → "Every 3 months" */
const repeatsLabel = (months: number) => periodLabel(months).replace(/^e/, "E");

export function SubscriptionForm({ id, book, onDone }: SubscriptionFormProps) {
  const subs = useSubscriptions();
  const isNew = id === "new";
  const existing = isNew ? null : (subs?.find((s) => s.id === id) ?? null);

  const [form, setForm] = useState<Form | null>(null);
  const opened = useRef<Form | null>(null); // what the form showed when opened, to tell unsaved changes
  const original = useRef<MoneySubscription | null>(null); // the subscription as it was opened (null for a new one)
  const [touched, setTouched] = useState<Set<SubscriptionField>>(new Set());
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const leaving = useRef(false);

  // Fill the form once, when the subscriptions have loaded; later database changes don't overwrite typing
  useEffect(() => {
    if (form || subs === null) return;
    if (!isNew && !existing) return; // shown as "not on this device" below
    const start = existing ? formFromSubscription(existing) : newSubscription(book, new Date(), crypto.randomUUID());
    opened.current = start;
    original.current = existing;
    setForm(start);
  }, [subs, existing, form, isNew, book]);

  const dirty = !!form && !!opened.current && subscriptionChanged(form, opened.current);
  // Leaving with unsaved changes (Back, another screen) asks first; Save, Cancel and Archive leave on purpose
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
  );

  if (!form) {
    if (subs === null || isNew || existing) return <p className="muted">Loading…</p>;
    return (
      <Frame back="Subscriptions" onBack={onDone}>
        <p className="muted">This subscription isn't on this device. It may have been archived — see the Archive page.</p>
      </Frame>
    );
  }
  // Archived on another device while open: the fields stay visible (nothing typed disappears) but can't be saved
  const gone = !isNew && !existing && !saving;

  const errors = validateSubscription(form);
  const valid = Object.keys(errors).length === 0;
  const shown = (field: SubscriptionField) => (touched.has(field) ? errors[field] : undefined);
  const touch = (...fields: SubscriptionField[]) => setTouched((t) => new Set([...t, ...fields]));

  function edit(change: Partial<Form>) {
    setForm((current) => current && { ...current, ...change });
    setProblem("");
  }

  function leave() {
    if (leaving.current) return; // e.g. Cancel while a save finishes: once, or it goes back two screens
    leaving.current = true;
    onDone();
  }

  async function save() {
    if (!form || !valid || saving || gone) return;
    setSaving(true);
    setProblem("");
    try {
      await putSubscription(toSubscription(form, existing ?? original.current, serverNow()));
      leave();
    } catch (e) {
      setProblem(`Couldn't save on this device: ${message(e)}`);
      setSaving(false);
    }
  }

  async function archive() {
    if (!form || saving) return;
    setSaving(true);
    setProblem("");
    try {
      await archiveSubscription(form.id);
      leave();
    } catch (e) {
      setProblem(`Couldn't archive on this device: ${message(e)}`);
      setSaving(false);
    }
  }

  return (
    // ← asks first when there are unsaved changes (the Back blocker); Cancel discards on purpose
    <Frame back="Subscriptions" onBack={onDone}>
      <form
        className="money-form"
        onSubmit={(e) => {
          e.preventDefault();
          touch(...FIELDS);
          void save();
        }}
      >
        <h2>{isNew ? "New subscription" : "Subscription"}</h2>
        {gone && (
          <p className="error">
            This subscription was archived on another device, so it can't be changed here. Restore it from the Archive page
            first.
          </p>
        )}

        <Field label="Name" error={shown("name")}>
          <input
            autoComplete="off"
            autoFocus={isNew}
            value={form.name}
            onChange={(e) => edit({ name: e.target.value })}
            onBlur={() => touch("name")}
          />
        </Field>

        <Field label="Amount" error={shown("amount")}>
          <input
            inputMode="decimal"
            autoComplete="off"
            value={form.amount}
            placeholder="0.00"
            onChange={(e) => edit({ amount: e.target.value })}
            onBlur={() => touch("amount")}
          />
        </Field>

        <CurrencyField
          value={form.currency}
          lastForeign={null}
          error={shown("currency")}
          onChange={(currency) => {
            edit({ currency });
            touch("currency");
          }}
        />

        <Field label="Repeats">
          <select value={form.period_months} onChange={(e) => edit({ period_months: Number(e.target.value) })}>
            {periodChoices(original.current?.period_months ?? 1).map((months) => (
              <option key={months} value={months}>
                {repeatsLabel(months)}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Renews on" error={shown("renews_on")}>
          <input
            type="date"
            value={form.renews_on}
            onChange={(e) => {
              edit({ renews_on: e.target.value });
              touch("renews_on");
            }}
          />
          <span className="muted money-hint">Any renewal date. The next ones are counted from it.</span>
        </Field>

        <Field label="Book">
          <select value={form.book} onChange={(e) => edit({ book: e.target.value as Book })}>
            {BOOKS.map((b) => (
              <option key={b} value={b}>
                {BOOK_LABELS[b]}
              </option>
            ))}
          </select>
        </Field>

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
        {confirmArchive && !gone && (
          <div className="money-confirm">
            <p>Archive this subscription? Its renewals leave the calendar. Restore it from the Archive page.</p>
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

      <LeaveQuestion
        blocker={blocker}
        canSave={valid && !gone}
        onSave={() => void save()}
        onDiscard={() => {
          leaving.current = true;
        }}
      />
    </Frame>
  );
}
