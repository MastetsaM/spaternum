// The Projects section: a grid of projects, New project and Import (projects_spec.md, Grid and Import).
// Online only — it calls the server each time.

import { FileArchive, FolderInput, Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { loadSettings } from "../api/settings";
import { Layout } from "../layout/Layout";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { bundleFolder, pickFolder, pruneClones } from "../projects/pc";
import {
  createProject,
  errorMessage,
  formatDate,
  importName,
  importProject,
  listProjects,
  statusLabel,
  type Project,
} from "../projects/projects";

/** What the open form makes: a new project from the template, or an import of a zip or folder. */
type Making = { kind: "new" } | { kind: "zip"; file: File } | { kind: "folder"; path: string };

export function ProjectsScreen() {
  const settings = loadSettings()!; // the app only opens this screen once settings are saved
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null); // null = loading or failed
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0); // Retry bumps it to load again
  const [making, setMaking] = useState<Making | null>(null);
  const zipInput = useRef<HTMLInputElement>(null);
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
      {!making && (
        <div className="new-buttons">
          <button onClick={() => setMaking({ kind: "new" })}>
            <Plus size={16} /> New project
          </button>
          <button onClick={() => zipInput.current?.click()}>
            <FileArchive size={16} /> Import zip
          </button>
          {!RECORDS_HERE && (
            <button onClick={() => pickFolder().then((path) => path && setMaking({ kind: "folder", path }))}>
              <FolderInput size={16} /> Import folder
            </button>
          )}
          <input
            ref={zipInput}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // picking the same file again still fires
              if (file) setMaking({ kind: "zip", file });
            }}
          />
        </div>
      )}
      {making && (
        <ProjectForm
          key={making.kind}
          making={making}
          onCancel={() => setMaking(null)}
          onCreated={(p) => navigate(`/projects/${p.id}`)}
        />
      )}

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

function ProjectForm({
  making,
  onCancel,
  onCreated,
}: {
  making: Making;
  onCancel: () => void;
  onCreated: (p: Project) => void;
}) {
  const settings = loadSettings()!;
  const source = making.kind === "zip" ? making.file.name : making.kind === "folder" ? making.path : "";
  const [name, setName] = useState(source ? importName(source) : "");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function make(name: string, description: string): Promise<Project> {
    if (making.kind === "zip") return importProject(settings, name, description, "zip", making.file);
    if (making.kind === "folder")
      return bundleFolder(making.path).then((bundle) => importProject(settings, name, description, "bundle", bundle));
    return createProject(settings, name, description);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onCreated(await make(name.trim(), description.trim()));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const verb = making.kind === "new" ? "Create" : "Import";
  return (
    <form className="project-form" onSubmit={submit}>
      {source && <p className="muted">Importing {source}, as it is (no template).</p>}
      <input autoFocus placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <input placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <div className="new-buttons">
        <button type="submit" className="primary" disabled={busy || !name.trim()}>
          {busy ? `${verb === "Create" ? "Creating" : "Importing"}…` : verb}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
