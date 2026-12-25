// The pieces Money's three forms share (entry, subscription, invoice): the frame with its back link, a labelled field,
// the currency picker, and the question when leaving with unsaved changes (money/10-contract2_spec.md).

import { ArrowLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Blocker } from "react-router";
import { currencyOptions } from "../../money/entries";

const OTHER = "__other__";

/** The form's page; `back` names the list the link leads to. */
export function Frame({ back, onBack, children }: { back: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="money-form-frame">
      <button type="button" className="money-back" onClick={onBack}>
        <ArrowLeft size={16} /> {back}
      </button>
      {children}
    </div>
  );
}

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="money-field">
      <span>{label}</span>
      {children}
      {error && <span className="error money-hint">{error}</span>}
    </label>
  );
}

type CurrencyFieldProps = {
  value: string;
  lastForeign: string | null; // the last currency used besides EUR, offered second; null = none
  error?: string;
  onChange: (currency: string) => void;
  children?: ReactNode; // a hint under the picker
};

/** The ECB's currencies, or "Other…" and a typed code. Mount it once the value to edit is known. */
export function CurrencyField({ value, lastForeign, error, onChange, children }: CurrencyFieldProps) {
  const [other, setOther] = useState(() => !currencyOptions(lastForeign).includes(value));
  return (
    <Field label="Currency" error={error}>
      <div className="money-currency">
        <select
          value={other ? OTHER : value}
          onChange={(e) => {
            const typed = e.target.value === OTHER;
            setOther(typed);
            onChange(typed ? "" : e.target.value);
          }}
        >
          {currencyOptions(lastForeign, value).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
          <option value={OTHER}>Other…</option>
        </select>
        {other && (
          <input
            aria-label="Currency code"
            placeholder="e.g. AOA"
            maxLength={3}
            autoCapitalize="characters"
            value={value}
            onChange={(e) => onChange(e.target.value.toUpperCase().trim())}
          />
        )}
      </div>
      {children}
    </Field>
  );
}

type LeaveQuestionProps = {
  blocker: Blocker; // the form's own useBlocker
  sending?: boolean; // nothing unsaved, but something is on its way to the server: leaving goes on by itself once it's done
  canSave: boolean; // without it only Discard and Keep editing are offered
  onSave: () => void;
  onDiscard: () => void; // called just before leaving
};

// The question sits under the form: on a phone that can be below the screen, and ← would seem to do nothing
const scrollToIt = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** "Unsaved changes": shown while the form's blocker holds a navigation back. */
export function LeaveQuestion({ blocker, sending = false, canSave, onSave, onDiscard }: LeaveQuestionProps) {
  if (blocker.state !== "blocked") return null;
  return (
    <div className="money-confirm money-leave" role="alert" ref={scrollToIt}>
      <p>{sending ? "Still sending…" : "Unsaved changes"}</p>
      <div className="money-form-buttons">
        {canSave && !sending && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              blocker.reset();
              onSave();
            }}
          >
            Save
          </button>
        )}
        <button
          type="button"
          className="danger"
          onClick={() => {
            onDiscard();
            blocker.proceed();
          }}
        >
          {sending ? "Leave anyway" : "Discard"}
        </button>
        <button type="button" onClick={() => blocker.reset()}>
          {sending ? "Stay" : "Keep editing"}
        </button>
      </div>
    </div>
  );
}
