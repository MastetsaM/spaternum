// + New card (03-client_spec.md): a title field and Add. The card lands in Backlog with the filtered feature, if
// any. On All boards a project select comes first (preselected from the project filter); Add stays off until a
// project is picked. A failed Add keeps the title. After Add the field empties for the next card.

import { useState } from "react";
import { loadSettings } from "../../api/settings";
import { createCard, type Card } from "../../board/board";
import { failure, fieldError, GONE_PROJECT } from "../../board/display";
import type { Project } from "../../projects/projects";

type Props = {
  projectId: string | null; // a project's board; null = All boards (pick one)
  projects: Project[] | null; // All boards: the active projects
  preset: { project: string | null; feature: string | null }; // from the filter
  onCreated: (card: Card) => void;
  onClose: () => void;
};

export function NewCard({ projectId, projects, preset, onCreated, onClose }: Props) {
  const settings = loadSettings()!;
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState(projectId ?? preset.project ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const project = projectId ?? picked;
  // The filtered feature belongs to the filtered project: a card for another project gets none
  const feature = projectId || picked === preset.project ? preset.feature : null;

  async function add() {
    setBusy(true);
    setError("");
    try {
      onCreated(await createCard(settings, project, {
        title: title.trim(),
        feature_id: feature,
        // the generated NewCard type asks for the fields the server defaults: sent with those defaults
        description: "",
        column: "backlog",
        blocked: false,
        blocked_reason: "",
      }));
      setTitle("");
    } catch (e) {
      setError(failure(e) === "gone" ? GONE_PROJECT : fieldError(e)); // the title stays, so Add retries
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="new-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim() && project && !busy) void add();
      }}
    >
      {!projectId && (
        <select value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Project">
          <option value="">Project</option>
          {(projects ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Title" autoFocus />
      {error && <p className="error">{error}</p>}
      <div className="board-buttons">
        <button type="submit" className="primary" disabled={busy || !title.trim() || !project}>
          Add
        </button>
        <button type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
