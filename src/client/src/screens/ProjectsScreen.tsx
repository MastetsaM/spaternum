// The Projects section: a grid of projects, and New project (projects_spec.md, Grid).
// Online only — it calls the server each time.

import { Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { loadSettings } from "../api/settings";
import { Layout } from "../layout/Layout";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { pruneClones } from "../projects/pc";
import { createProject, errorMessage, formatDate, listProjects, statusLabel, type Project } from "../projects/projects";

export function ProjectsScreen() {
  const settings = loadSettings()!; // the app only opens this screen once settings are saved
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null); // null = loading or failed
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0); // Retry bumps it to load again
  const [adding, setAdding] = useState(false);
  const [unpushed, setUnpushed] = useState<string[]>([]); // PC: clones of archived projects kept

  useEffect(() => {
    let current = true;
    setProjects(null);
    setError("");
    listProjects(settings).then(
      (list) => {
        if (!current) return;
        setProjects(list);
        // PC: clones of projects archived elsewhere (e.g. on the phone) go, unless they have unpushed changes
        if (!RECORDS_HERE) pruneClones(list.map((p) => p.folder)).then(setUnpushed, () => {});
      },
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  return (
    <Layout title="Projects">
      {!adding && (
        <div className="new-buttons">
          <button onClick={() => setAdding(true)}>
            <Plus size={16} /> New project
          </button>
        </div>
      )}
      {adding && <NewProjectForm onCancel={() => setAdding(false)} onCreated={(p) => navigate(`/projects/${p.id}`)} />}

      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {unpushed.length > 0 && (
        <p className="error">
          Archived, but kept on this PC because of changes not pushed: {unpushed.join(", ")}. Push them, and
          they'll be removed next time.
        </p>
      )}
      {projects === null && !error && <p className="muted">Loading…</p>}
      {projects?.length === 0 && <p className="muted">No projects yet.</p>}

      {projects && projects.length > 0 && (
        <ul className="project-grid">
          {projects.map((p) => (
            <li key={p.id}>
              <Link to={`/projects/${p.id}`}>
                <div className="project-name">{p.name}</div>
                <div className="muted">{statusLabel(p.status)}</div>
                <div className="muted">{p.client_id ? "Client linked" : "No client"}</div>
                <div className="muted">Updated {formatDate(p.updated_at)}</div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

function NewProjectForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (p: Project) => void }) {
  const settings = loadSettings()!;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onCreated(await createProject(settings, name.trim(), description.trim()));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="project-form" onSubmit={submit}>
      <input autoFocus placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <input placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <div className="new-buttons">
        <button type="submit" className="primary" disabled={busy || !name.trim()}>
          {busy ? "Creating…" : "Create"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
