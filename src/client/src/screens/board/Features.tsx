// A project's features (03-client_spec.md, Features): listed with name and spec path, each editable, and New
// feature. FeatureForm (name + optional spec path) is also the card detail's "New feature…".
// Spec links open in the project's reader, greyed with "(file not found)" when the path isn't in the project's tree.

import { Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { call } from "../../api/client";
import { loadSettings } from "../../api/settings";
import { changeFeature, createFeature, type Feature } from "../../board/board";
import { fieldError, specHref, specState } from "../../board/display";
import type { TreeEntry } from "../../projects/projects";

/** The project's file paths, for the spec links: undefined while reading, null when the tree couldn't be read. */
export function useProjectFiles(projectId: string | null): Set<string> | null | undefined {
  const [files, setFiles] = useState<Set<string> | null | undefined>(undefined);
  useEffect(() => {
    if (!projectId) return;
    let current = true;
    setFiles(undefined);
    call<TreeEntry[]>(loadSettings()!, `/api/projects/${projectId}/tree`).then(
      (entries) => current && setFiles(new Set(entries.filter((e) => e.kind === "file").map((e) => e.path))),
      () => current && setFiles(null), // shown as a normal link: the reader then shows its own error
    );
    return () => {
      current = false;
    };
  }, [projectId]);
  return files;
}

/** "Spec: <path>", a link to the reader, or greyed when the file is gone or the tree couldn't be read. */
export function SpecLink({ projectId, path, files }: { projectId: string; path: string | null; files: Set<string> | null | undefined }) {
  const state = specState(path, files ?? null);
  if (state === "none" || !path) return null;
  if (state === "missing")
    return (
      <span className="spec-link missing">
        Spec: {path} (file not found)
      </span>
    );
  if (state === "unchecked") return <span className="spec-link missing">Spec: {path} (not checked)</span>;
  return (
    <Link className="spec-link" to={specHref(projectId, path)}>
      Spec: {path}
    </Link>
  );
}

type FormProps = {
  initial?: Feature;
  submitLabel: string; // "Add", or ✓ for an edit
  onSave: (name: string, specPath: string | null) => Promise<void>; // throws to keep the form open with the error
  onCancel: () => void;
};

export function FeatureForm({ initial, submitLabel, onSave, onCancel }: FormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [spec, setSpec] = useState(initial?.spec_path ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave(name.trim(), spec.trim() || null);
    } catch (e) {
      setError(fieldError(e)); // the text stays
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="feature-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !busy) void save();
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Feature name" autoFocus />
      <input value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="Spec path (optional), e.g. planning/specs/notes_spec.md" aria-label="Spec path" />
      {error && <p className="error">{error}</p>}
      <div className="board-buttons">
        <button type="submit" disabled={busy || !name.trim()}>
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Props = { projectId: string; features: Feature[]; onChanged: () => void; onClose: () => void };

export function Features({ projectId, features, onChanged, onClose }: Props) {
  const settings = loadSettings()!;
  const files = useProjectFiles(projectId);
  const [editing, setEditing] = useState<string | null>(null); // a feature's id, or "new"

  return (
    <section className="board-features">
      <div className="board-panel-head">
        <h3 className="panel-label">Features</h3>
        <button className="icon" title="Close" aria-label="Close features" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      {features.length === 0 && editing !== "new" && <p className="muted">No features yet.</p>}
      <ul>
        {features.map((f) =>
          editing === f.id ? (
            <li key={f.id}>
              <FeatureForm
                initial={f}
                submitLabel="Save"
                onCancel={() => setEditing(null)}
                onSave={async (name, spec) => {
                  await changeFeature(settings, f.id, { name, spec_path: spec });
                  setEditing(null);
                  onChanged();
                }}
              />
            </li>
          ) : (
            <li key={f.id}>
              <div className="feature-row">
                <span className="feature-name">{f.name}</span>
                <button className="icon" title="Edit" aria-label={`Edit ${f.name}`} onClick={() => setEditing(f.id)}>
                  <Pencil size={16} />
                </button>
              </div>
              <SpecLink projectId={projectId} path={f.spec_path} files={files} />
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <FeatureForm
          submitLabel="Add"
          onCancel={() => setEditing(null)}
          onSave={async (name, spec) => {
            await createFeature(settings, projectId, name, spec);
            setEditing(null);
            onChanged();
          }}
        />
      ) : (
        <button onClick={() => setEditing("new")}>
          New feature
        </button>
      )}
    </section>
  );
}
