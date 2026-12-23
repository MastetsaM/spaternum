// A card's comments (03-client_spec.md, Card detail → Comments): oldest first, each in Markdown with its date-time
// and "edited"; ✎ edits one in a text box (✓/✗); a box at the bottom adds one. A failed save keeps the text.

import { Check, Pencil, X } from "lucide-react";
import { useState } from "react";
import { loadSettings } from "../../api/settings";
import { addComment, editComment, type Comment } from "../../board/board";
import { failure, fieldError, formatDateTime } from "../../board/display";
import { Md } from "./Md";

type Props = {
  cardId: string;
  comments: Comment[];
  onSaved: (comment: Comment) => void; // added or edited
  onGone: () => void; // the card was archived elsewhere (404)
};

export function Comments({ cardId, comments, onSaved, onGone }: Props) {
  const settings = loadSettings()!;
  const [text, setText] = useState(""); // the new comment
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({}); // comments being edited: id → text
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const setDraft = (id: string, value: string | null) =>
    setDrafts((d) => {
      const next = { ...d };
      if (value === null) delete next[id];
      else next[id] = value;
      return next;
    });

  async function add() {
    setAdding(true);
    setAddError("");
    try {
      onSaved(await addComment(settings, cardId, text.trim()));
      setText("");
    } catch (e) {
      if (failure(e) === "gone") onGone();
      else setAddError(fieldError(e)); // the text stays, so Add retries
    } finally {
      setAdding(false);
    }
  }

  async function save(id: string) {
    setSaving(id);
    setErrors((x) => ({ ...x, [id]: "" }));
    try {
      onSaved(await editComment(settings, id, drafts[id].trim()));
      setDraft(id, null);
    } catch (e) {
      if (failure(e) === "gone") onGone();
      else setErrors((x) => ({ ...x, [id]: fieldError(e) }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="card-comments-list">
      <h3 className="panel-label">Comments</h3>
      {comments.length === 0 && <p className="muted">No comments yet.</p>}
      <ul>
        {comments.map((c) => {
          const draft = drafts[c.id];
          return (
            <li key={c.id}>
              <div className="card-comment-head">
                <span className="muted">
                  {formatDateTime(c.created_at)}
                  {c.edited_at && " · edited"}
                </span>
                {draft === undefined ? (
                  <button className="icon" title="Edit" aria-label="Edit comment" onClick={() => setDraft(c.id, c.body)}>
                    <Pencil size={16} />
                  </button>
                ) : (
                  <>
                    <button className="icon" title="Save" aria-label="Save comment" disabled={saving === c.id || !draft.trim()} onClick={() => void save(c.id)}>
                      <Check size={16} />
                    </button>
                    <button className="icon" title="Cancel" aria-label="Cancel" disabled={saving === c.id} onClick={() => setDraft(c.id, null)}>
                      <X size={16} />
                    </button>
                  </>
                )}
              </div>
              {errors[c.id] && draft !== undefined && <p className="error">{errors[c.id]}</p>}
              {draft === undefined ? (
                <Md text={c.body} />
              ) : (
                <textarea value={draft} onChange={(e) => setDraft(c.id, e.target.value)} rows={4} autoFocus />
              )}
            </li>
          );
        })}
      </ul>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-label="New comment" />
      {addError && <p className="error">{addError}</p>}
      <button onClick={() => void add()} disabled={adding || !text.trim()}>
        Add comment
      </button>
    </section>
  );
}
