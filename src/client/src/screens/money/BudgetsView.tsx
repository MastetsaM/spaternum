// The Budgets view (money/03-reports_spec.md): for the book and month in the address, each category with a monthly
// limit, what's used (a bar, "€120 of €300"), and entries still waiting for a rate. A row at the bottom sets a limit
// for a category without one; tapping a budget edits it inline (new amount, or Remove limit). Online only: when the
// server can't be reached the view says so with Retry, and a typed amount stays in its field.
// Props are fixed by the contract (money/00-contract_spec.md).

import { useEffect, useState, type FormEvent } from "react";
import { loadSettings } from "../../api/settings";
import { getBudgets, setBudget } from "../../money/api";
import { amountCents } from "../../money/entries";
import {
  barWidth,
  budgetRows,
  centsInput,
  categoriesWithoutBudget,
  moneyError,
  replaceBudget,
  type BudgetRow,
} from "../../money/reports";
import { useCategories } from "../../money/store";
import { BOOK_LABELS, type Budget } from "../../money/types";
import { monthLabel } from "../../money/view";
import type { ViewProps } from "./props";

const OFFLINE = "Budgets need the server";
const AMOUNT_HINT = "Type an amount in euros, like 300 or 12,50.";

export function BudgetsView({ book, month }: ViewProps) {
  const settings = loadSettings();
  const categories = useCategories();
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  // The inline editor of one budget
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  // The "Set a budget" row
  const [newCategory, setNewCategory] = useState("");
  const [newText, setNewText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<{ where: string; text: string } | null>(null);

  useEffect(() => {
    let current = true;
    setLoadError("");
    if (!settings) {
      setLoadError(OFFLINE);
      return;
    }
    getBudgets(settings, month, book).then(
      (list) => current && setBudgets(list),
      (e) => current && setLoadError(moneyError(e, OFFLINE)),
    );
    return () => {
      current = false;
    };
  }, [book, month, attempt]);

  // Another book or month: the old list and the open editor don't belong to it
  useEffect(() => {
    setBudgets(null);
    setEditing(null);
    setSaveError(null);
    setNewCategory("");
  }, [book, month]);

  /** Saves a limit (cents) or removes it (null); keeps what was typed when it fails. */
  async function save(categoryId: string, limitCents: number | null, where: string): Promise<boolean> {
    if (!settings) return false;
    setBusy(true);
    setSaveError(null);
    try {
      // The answer is the budget for the month shown: put it in the list straight away. Reading the list again
      // right after the save could miss it (the server commits after answering; see the run log, 2026-12-23).
      const answer = await setBudget(settings, categoryId, limitCents, month);
      setBudgets((list) => replaceBudget(list, answer));
      return true;
    } catch (e) {
      setSaveError({ where, text: moneyError(e, `${OFFLINE} — nothing was saved.`) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: FormEvent, row: BudgetRow) {
    e.preventDefault();
    const cents = amountCents(editText);
    if (cents === null) return;
    if (await save(row.categoryId, cents, row.categoryId)) setEditing(null);
  }

  async function removeLimit(row: BudgetRow) {
    if (await save(row.categoryId, null, row.categoryId)) setEditing(null);
  }

  async function addBudget(e: FormEvent) {
    e.preventDefault();
    const cents = amountCents(newText);
    if (!newCategory || cents === null) return;
    if (await save(newCategory, cents, "new")) {
      setNewCategory("");
      setNewText("");
    }
  }

  function startEdit(row: BudgetRow) {
    setEditing(row.categoryId);
    setEditText(centsInput(row.limitCents));
    setSaveError(null);
  }

  const rows = budgets && categories ? budgetRows(budgets, categories) : null;
  const choices = budgets && categories ? categoriesWithoutBudget(categories, budgets, book) : [];
  const newCents = amountCents(newText);
  const errorAt = (where: string) => saveError?.where === where && <p className="error">{saveError.text}</p>;

  return (
    <div className="money-report">
      <h2 className="money-report-title">
        Budgets <span className="muted">· {BOOK_LABELS[book]} · {monthLabel(month)}</span>
      </h2>
      {loadError && (
        <p className="error">
          {loadError} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!rows && !loadError && <p className="muted">Loading…</p>}
      {rows?.length === 0 && <p className="muted">No budgets in {BOOK_LABELS[book]} yet.</p>}
      {rows && rows.length > 0 && (
        <ul className="money-budgets">
          {rows.map((row) => (
            <li key={row.categoryId} className={row.hidden ? "money-archived" : ""}>
              {editing === row.categoryId ? (
                <form className="money-budget-edit" onSubmit={(e) => saveEdit(e, row)}>
                  <div className="money-row-head">
                    <span className="money-name">{row.label}</span>
                    <span className="muted">{row.text}</span>
                  </div>
                  <div className="money-inline">
                    <input
                      autoFocus
                      inputMode="decimal"
                      aria-label={`Monthly limit for ${row.label}, in euros`}
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && !busy && setEditing(null)}
                    />
                    <button type="submit" className="primary" disabled={busy || amountCents(editText) === null}>
                      Save
                    </button>
                  </div>
                  {editText.trim() && amountCents(editText) === null && <p className="muted">{AMOUNT_HINT}</p>}
                  {errorAt(row.categoryId)}
                  <div className="new-buttons">
                    <button type="button" className="danger" onClick={() => removeLimit(row)} disabled={busy}>
                      Remove limit
                    </button>
                    <button type="button" onClick={() => setEditing(null)} disabled={busy}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <button className="money-budget" onClick={() => startEdit(row)} aria-label={`${row.label}: ${row.text}. Edit`}>
                  <span className="money-row-head">
                    <span className="money-name">{row.label}</span>
                    <span className={row.state === "over" ? "error" : "muted"}>{row.text}</span>
                  </span>
                  <span className={`money-bar money-${row.state}`} aria-hidden="true">
                    <span style={{ width: `${barWidth(row.percent)}%` }} />
                  </span>
                  <span className="money-meta">
                    <span className={row.state === "over" ? "error" : ""}>{row.rest}</span>
                    {row.state === "near" && <span> · {row.percent} % used</span>}
                    {row.waiting > 0 && <span> · {row.waiting} waiting</span>}
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {rows && (
        <form className="money-set" onSubmit={addBudget}>
          <h3 className="panel-label">Set a budget</h3>
          {choices.length === 0 ? (
            <p className="muted">
              {categories?.some((c) => c.book === book && !c.hidden)
                ? `Every category in ${BOOK_LABELS[book]} has a budget.`
                : `No categories in ${BOOK_LABELS[book]} yet.`}
            </p>
          ) : (
            <>
              <div className="money-inline">
                <select aria-label="Category" value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                  <option value="">Category…</option>
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  inputMode="decimal"
                  placeholder="€ per month"
                  aria-label="Monthly limit in euros"
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                />
                <button type="submit" className="primary" disabled={busy || !newCategory || newCents === null}>
                  Set
                </button>
              </div>
              {newText.trim() && newCents === null && <p className="muted">{AMOUNT_HINT}</p>}
              {errorAt("new")}
            </>
          )}
        </form>
      )}
    </div>
  );
}
