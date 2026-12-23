// One card, opened from the board (03-client_spec.md, Card detail): beside the columns on the PC, the whole main
// area on the phone. Every field saves on its own (latest write wins on the server). A text being edited keeps its
// box when the card is read again (live events), and keeps its text when a save fails, with the error above ✓.
// 404 (archived on another device) → the board closes it and says so.

import { Check, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { loadSettings } from "../../api/settings";
import {
  archiveCard,
  changeCard,
  COLUMNS,
  createFeature,
  errorMessage,
  getCard,
  type Card,
  type CardChange,
  type CardDetail as Detail,
  type Column,
  type Comment,
  type Feature,
} from "../../board/board";
import { blockedChange, failure, fieldError } from "../../board/display";
import { Comments } from "./Comments";
import { FeatureForm, SpecLink, useProjectFiles } from "./Features";
import { Md } from "./Md";

type Props = {
  id: string;
  allBoards: boolean;
  features: Feature[]; // the card's project's features (All boards: every loaded project's, filtered here)
  tick: number; // changes when the board was read again: read the card again too
  onClose: () => void;
  onGone: () => void; // 404: archived (or its project) on another device
  onChanged: (card: Card) => void; // a field saved: the board shows it and reads again
  onMove: (card: Card, to: Column) => Promise<Card | string | null>; // the board's move: the card, why it failed, or null (404, the board closes this)
  onArchived: (card: Card) => void;
  onFeaturesChanged: () => void;
};

const NEW_FEATURE = "__new";

export function CardDetail({ id, allBoards, features, tick, onClose, onGone, onChanged, onMove, onArchived, onFeaturesChanged }: Props) {
  const settings = loadSettings()!;
  const [card, setCard] = useState<Detail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({}); // per field
  const [busy, setBusy] = useState<string | null>(null); // the field being saved
  const [title, setTitle] = useState<string | null>(null); // drafts: null = not editing
  const [description, setDescription] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [newFeature, setNewFeature] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const files = useProjectFiles(card?.project_id ?? null);
  const box = useRef<HTMLElement>(null);

  // A different card starts clean
  useEffect(() => {
    setCard(null);
    setTitle(null);
    setDescription(null);
    setReason(null);
    setErrors({});
    setNewFeature(false);
    setConfirmArchive(false);
    box.current?.scrollIntoView?.({ block: "nearest" }); // on the phone the page may be scrolled down a long column
  }, [id]);

  useEffect(() => {
    let current = true;
    getCard(settings, id).then(
      (c) => {
        if (!current) return;
        setCard(c);
        setLoadError("");
      },
      (e) => {
        if (!current) return;
        if (failure(e) === "gone") onGone();
        else setLoadError(errorMessage(e)); // a card already shown stays; the line says the reread failed
      },
    );
    return () => {
      current = false;
    };
  }, [id, tick, attempt]);

  const setError = (field: string, text: string) => setErrors((x) => ({ ...x, [field]: text }));

  /** Saves some fields; true when saved. A failure keeps the drafts and shows its line. */
  async function save(field: string, fields: CardChange): Promise<boolean> {
    setBusy(field);
    setError(field, "");
    try {
      const saved = await changeCard(settings, id, fields);
      setCard((c) => c && { ...c, ...saved });
      onChanged(saved);
      return true;
    } catch (e) {
      if (failure(e) === "gone") onGone();
      else setError(field, fieldError(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function move(to: Column) {
    if (!card || to === card.column) return;
    setBusy("column");
    setError("column", "");
    try {
      const moved = await onMove(card, to);
      if (typeof moved === "string") setError("column", moved);
      else if (moved) setCard((c) => c && { ...c, ...moved });
    } finally {
      setBusy(null);
    }
  }

  async function archive() {
    if (!card) return;
    setBusy("archive");
    setError("archive", "");
    try {
      await archiveCard(settings, id);
      onArchived(card);
    } catch (e) {
      if (failure(e) === "gone") onGone();
      else setError("archive", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const commentSaved = (comment: Comment) => {
    setCard((c) => {
      if (!c) return c;
      const known = c.comments.some((x) => x.id === comment.id);
      const comments = known ? c.comments.map((x) => (x.id === comment.id ? comment : x)) : [...c.comments, comment];
      return { ...c, comments, comment_count: comments.length };
    });
    if (card) onChanged({ ...card, comment_count: card.comments.length + (card.comments.some((x) => x.id === comment.id) ? 0 : 1) });
  };

  const close = (
    <button className="icon card-detail-close" title="Close" aria-label="Close card" onClick={onClose}>
      <X size={20} />
    </button>
  );

  if (!card)
    return (
      <aside className="card-detail" ref={box}>
        <div className="card-detail-head">{close}</div>
        {loadError ? (
          <p className="error">
            {loadError} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </aside>
    );

  const own = features.filter((f) => f.project_id === card.project_id);
  const feature = own.find((f) => f.id === card.feature_id) ?? null;
  const line = (field: string) => errors[field] && <p className="error">{errors[field]}</p>;

  return (
    <aside className="card-detail" ref={box}>
      <div className="card-detail-head">
        {title === null ? (
          <>
            <h2 className="card-detail-title">{card.title}</h2>
            <button className="icon" title="Edit title" aria-label="Edit title" onClick={() => setTitle(card.title)}>
              <Pencil size={16} />
            </button>
          </>
        ) : (
          <form
            className="card-detail-title-edit"
            onSubmit={async (e) => {
              e.preventDefault();
              if (title.trim() && (await save("title", { title: title.trim() }))) setTitle(null);
            }}
          >
            <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" autoFocus />
            <button type="submit" className="icon" title="Save" aria-label="Save title" disabled={busy === "title" || !title.trim()}>
              <Check size={16} />
            </button>
            <button type="button" className="icon" title="Cancel" aria-label="Cancel" disabled={busy === "title"} onClick={() => setTitle(null)}>
              <X size={16} />
            </button>
          </form>
        )}
        {close}
      </div>
      {title !== null && line("title")}
      {loadError && <p className="error">{loadError}</p>}
      {allBoards && (
        <Link className="card-detail-project" to={`/projects/${card.project_id}?board=1`}>
          {card.project_name}
        </Link>
      )}

      <label className="board-field">
        Move to
        <select value={card.column} disabled={busy === "column"} onChange={(e) => void move(e.target.value as Column)}>
          {COLUMNS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      {line("column")}

      <div className="board-field">
        <label className="board-check">
          <input
            type="checkbox"
            checked={card.blocked}
            disabled={busy === "blocked"}
            onChange={async (e) => {
              if (await save("blocked", blockedChange(e.target.checked, reason))) setReason(null);
            }}
          />
          Blocked
        </label>
        {card.blocked && (
          <form
            className="board-inline"
            onSubmit={async (e) => {
              e.preventDefault();
              if (reason !== null && (await save("blocked", { blocked_reason: reason.trim() }))) setReason(null);
            }}
          >
            <input
              value={reason ?? card.blocked_reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason"
              aria-label="Reason"
            />
            {reason !== null && (
              <>
                <button type="submit" className="icon" title="Save" aria-label="Save reason" disabled={busy === "blocked"}>
                  <Check size={16} />
                </button>
                <button type="button" className="icon" title="Cancel" aria-label="Cancel" onClick={() => setReason(null)}>
                  <X size={16} />
                </button>
              </>
            )}
          </form>
        )}
      </div>
      {line("blocked")}

      <label className="board-field">
        Due date
        <span className="board-inline">
          <input
            type="date"
            value={card.due_date ?? ""}
            disabled={busy === "due"}
            onChange={(e) => void save("due", { due_date: e.target.value || null })}
          />
          {card.due_date && (
            <button type="button" className="icon" title="Clear the due date" aria-label="Clear the due date" onClick={() => void save("due", { due_date: null })}>
              <X size={16} />
            </button>
          )}
        </span>
      </label>
      {line("due")}

      <label className="board-field">
        Feature
        <select
          value={newFeature ? NEW_FEATURE : card.feature_id ?? ""}
          disabled={busy === "feature"}
          onChange={(e) => {
            const v = e.target.value;
            if (v === NEW_FEATURE) return setNewFeature(true);
            setNewFeature(false);
            void save("feature", { feature_id: v || null });
          }}
        >
          <option value="">None</option>
          {own.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
          <option value={NEW_FEATURE}>New feature…</option>
        </select>
      </label>
      {newFeature && (
        <FeatureForm
          submitLabel="Add"
          onCancel={() => setNewFeature(false)}
          onSave={async (name, spec) => {
            const made = await createFeature(settings, card.project_id, name, spec);
            onFeaturesChanged();
            setNewFeature(false);
            await save("feature", { feature_id: made.id });
          }}
        />
      )}
      {line("feature")}
      {feature?.spec_path && <SpecLink projectId={card.project_id} path={feature.spec_path} files={files} />}

      <section className="card-description">
        <div className="card-section-head">
          <h3 className="panel-label">Description</h3>
          {description === null ? (
            <button className="icon" title="Edit" aria-label="Edit description" onClick={() => setDescription(card.description)}>
              <Pencil size={16} />
            </button>
          ) : (
            <>
              <button
                className="icon"
                title="Save"
                aria-label="Save description"
                disabled={busy === "description"}
                onClick={async () => {
                  if (await save("description", { description })) setDescription(null);
                }}
              >
                <Check size={16} />
              </button>
              <button className="icon" title="Cancel" aria-label="Cancel" disabled={busy === "description"} onClick={() => setDescription(null)}>
                <X size={16} />
              </button>
            </>
          )}
        </div>
        {description !== null && line("description")}
        {description === null ? (
          card.description.trim() ? <Md text={card.description} /> : <p className="muted">No description.</p>
        ) : (
          <textarea className="card-description-edit" value={description} onChange={(e) => setDescription(e.target.value)} rows={10} autoFocus />
        )}
      </section>

      <Comments cardId={card.id} comments={card.comments} onSaved={commentSaved} onGone={onGone} />

      <div className="card-archive">
        {confirmArchive ? (
          <>
            <p>Archive "{card.title}"? It leaves the board; restore it from the Archive page.</p>
            <div className="board-buttons">
              <button className="danger" disabled={busy === "archive"} onClick={() => void archive()}>
                Archive
              </button>
              <button disabled={busy === "archive"} onClick={() => setConfirmArchive(false)}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <button onClick={() => setConfirmArchive(true)}>Archive</button>
        )}
        {line("archive")}
      </div>
    </aside>
  );
}
