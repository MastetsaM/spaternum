// The Categories view (money/03-reports_spec.md): the book's categories by name, each with Rename (inline) and
// Archive; New category at the bottom; Show archived lists hidden ones with Restore. Local writes (RxDB) that sync
// later, so it works offline. Archiving asks nothing (it's restored here); the row says so for a few seconds.
// Props are fixed by the contract (money/00-contract_spec.md).

import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  archivedCategory,
  bookCategories,
  nameProblem,
  newCategory,
  renamedCategory,
  restoredCategory,
} from "../../money/categories";
import { useCategories, putCategory } from "../../money/store";
import { BOOK_LABELS } from "../../money/types";
import { serverNow } from "../../sync/clock";
import type { MoneyCategory } from "../../sync/db";
import type { ViewProps } from "./props";

const NOTICE_MS = 4000;

const writeError = (e: unknown) => `Couldn't save on this device: ${e instanceof Error ? e.message : String(e)}`;

export function CategoriesView({ book }: ViewProps) {
  const categories = useCategories();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [newText, setNewText] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [justArchived, setJustArchived] = useState<string[]>([]);
  const [problem, setProblem] = useState<{ where: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);
  // Another book: its own rows, no half-done rename
  useEffect(() => {
    setRenaming(null);
    setProblem(null);
    setJustArchived([]);
  }, [book]);

  /** Writes one row; a failure is shown where it happened and the typed text stays. */
  async function write(row: MoneyCategory, where: string): Promise<boolean> {
    setBusy(true);
    try {
      await putCategory(row);
      setProblem(null);
      return true;
    } catch (e) {
      setProblem({ where, text: writeError(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!categories || busy) return;
    const refused = nameProblem(newText, book, categories);
    if (refused) return setProblem({ where: "new", text: refused });
    if (await write(newCategory(book, newText, crypto.randomUUID(), serverNow()), "new")) setNewText("");
  }

  async function rename(e: FormEvent, category: MoneyCategory) {
    e.preventDefault();
    if (!categories || busy) return;
    const refused = nameProblem(renameText, book, categories, category.id);
    if (refused) return setProblem({ where: category.id, text: refused });
    if (await write(renamedCategory(category, renameText, serverNow()), category.id)) setRenaming(null);
  }

  async function archive(category: MoneyCategory) {
    if (busy) return;
    if (!(await write(archivedCategory(category, serverNow()), category.id))) return;
    setJustArchived((ids) => [...ids, category.id]);
    timers.current.push(window.setTimeout(() => setJustArchived((ids) => ids.filter((id) => id !== category.id)), NOTICE_MS));
  }

  async function restore(category: MoneyCategory) {
    if (!categories || busy) return;
    const refused = nameProblem(category.name, book, categories, category.id);
    if (refused) return setProblem({ where: category.id, text: `${refused} Rename that one first.` });
    setJustArchived((ids) => ids.filter((id) => id !== category.id));
    await write(restoredCategory(category, serverNow()), category.id);
  }

  function startRename(category: MoneyCategory) {
    setRenaming(category.id);
    setRenameText(category.name);
    setProblem(null);
  }

  if (!categories) return <p className="muted">Loading…</p>;

  const notice = new Set(justArchived);
  // Just-archived rows stay in place for a few seconds with their notice
  const active = bookCategories(categories, book).concat(bookCategories(categories, book, true).filter((c) => notice.has(c.id)));
  active.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const archived = bookCategories(categories, book, true);
  const problemAt = (where: string) => problem?.where === where && <p className="error">{problem.text}</p>;

  return (
    <div className="money-report">
      <h2 className="money-report-title">
        Categories <span className="muted">· {BOOK_LABELS[book]}</span>
      </h2>
      {active.length === 0 && <p className="muted">No categories in {BOOK_LABELS[book]}.</p>}
      <ul className="money-categories">
        {active.map((c) =>
          c.hidden ? (
            <li key={c.id} className="money-archived">
              <span className="money-name">{c.name}</span>
              <span className="muted">Archived. Entries keep it.</span>
            </li>
          ) : renaming === c.id ? (
            <li key={c.id}>
              <form className="money-rename" onSubmit={(e) => rename(e, c)}>
                <div className="money-inline">
                  <input
                    autoFocus
                    maxLength={200}
                    aria-label={`New name for ${c.name}`}
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                  />
                  <button type="submit" className="primary" disabled={busy || !renameText.trim()}>
                    Save
                  </button>
                  <button type="button" onClick={() => setRenaming(null)} disabled={busy}>
                    Cancel
                  </button>
                </div>
                {problemAt(c.id)}
              </form>
            </li>
          ) : (
            <li key={c.id}>
              <div className="money-row-head">
                <span className="money-name">{c.name}</span>
                <span className="money-actions">
                  <button onClick={() => startRename(c)} disabled={busy}>
                    Rename
                  </button>
                  <button onClick={() => archive(c)} disabled={busy}>
                    Archive
                  </button>
                </span>
              </div>
              {problemAt(c.id)}
            </li>
          ),
        )}
      </ul>
      <form className="money-set" onSubmit={add}>
        <div className="money-inline">
          <input
            placeholder="New category"
            aria-label="New category name"
            maxLength={200}
            value={newText}
            onChange={(e) => {
              setNewText(e.target.value);
              if (problem?.where === "new") setProblem(null);
            }}
          />
          <button type="submit" disabled={busy || !newText.trim()}>
            <Plus size={16} /> New category
          </button>
        </div>
        {problemAt("new")}
      </form>
      <div className="new-buttons">
        <button onClick={() => setShowArchived((s) => !s)} aria-expanded={showArchived}>
          {showArchived ? "Hide archived" : "Show archived"}
        </button>
      </div>
      {showArchived && (
        <>
          {archived.length === 0 && <p className="muted">Nothing archived in {BOOK_LABELS[book]}.</p>}
          <ul className="money-categories">
            {archived.map((c) => (
              <li key={c.id} className="money-archived">
                <div className="money-row-head">
                  <span className="money-name">{c.name}</span>
                  <span className="money-actions">
                    <button onClick={() => restore(c)} disabled={busy}>
                      Restore
                    </button>
                  </span>
                </div>
                {problemAt(c.id)}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
