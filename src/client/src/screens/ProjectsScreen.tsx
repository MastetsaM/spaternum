// The Projects section: a grid of projects, New project and Import (projects_spec.md, Grid and Import).
// Online only — it calls the server each time.

import { FileArchive, FolderInput, Plus, SquareKanban } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { loadSettings } from "../api/settings";
import { clientName, listClients, withLinkedClients, type Client } from "../clients/clients";
import { Layout } from "../layout/Layout";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { bundleFolder, pickFolders, pruneClones } from "../projects/pc";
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

/** What one row of the open form makes: a new project from the template, or an import of a zip or folder.
 * Picking several zips or folders opens one row each, so each becomes its own project. */
type Making = { kind: "new" } | { kind: "zip"; file: File } | { kind: "folder"; path: string };

export function ProjectsScreen() {
  const settings = loadSettings()!; // the app only opens this screen once settings are saved
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null); // null = loading or failed
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0); // Retry bumps it to load again
  const [making, setMaking] = useState<Making[] | null>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [unpushed, setUnpushed] = useState<string[]>([]); // PC: clones of archived projects kept
  const [clients, setClients] = useState<Client[] | null>(null); // for the clients' names; null if it failed

  useEffect(() => {
    let current = true;
    setProjects(null);
    setError("");
    const loading = listProjects(settings);
    // the clients' names: the active ones, plus the archived ones a project links to (fetched once per id)
    Promise.all([listClients(settings), loading])
      .then(([active, list]) => withLinkedClients(settings, active, list.map((p) => p.client_id)))
      .then((c) => current && setClients(c), () => {});
    loading.then(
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
          <button onClick={() => setMaking([{ kind: "new" }])}>
            <Plus size={16} /> New project
          </button>
          <button onClick={() => zipInput.current?.click()}>
            <FileArchive size={16} /> Import zip
          </button>
          {!RECORDS_HERE && (
            <button
              onClick={() =>
                pickFolders().then((paths) => paths.length && setMaking(paths.map((path) => ({ kind: "folder", path }))))
              }
            >
              <FolderInput size={16} /> Import folder
            </button>
          )}
          <button onClick={() => navigate("/projects/boards")}>
            <SquareKanban size={16} /> All boards
          </button>
          <input
            ref={zipInput}
            type="file"
            accept=".zip,application/zip"
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = ""; // picking the same file again still fires
              if (files.length) setMaking(files.map((file) => ({ kind: "zip", file })));
            }}
          />
        </div>
      )}
      {making && (
        <ProjectForm
          making={making}
          onCancel={() => setMaking(null)}
          onOne={(p) => navigate(`/projects/${p.id}`)}
          onAllMade={() => {
            setMaking(null);
            setAttempt((n) => n + 1);
          }}
          onSomeMade={() => setAttempt((n) => n + 1)}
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
                <div className="muted">{clientName(p.client_id, clients)}</div>
                <div className="muted">Updated {formatDate(p.updated_at)}</div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

/** One row per project to make. Rows are made one after another; with a single row the app opens the
 * new project, with several it goes back to the grid, keeping only the rows that failed, with their reason. */
function ProjectForm({
  making,
  onCancel,
  onOne,
  onAllMade,
  onSomeMade,
}: {
  making: Making[];
  onCancel: () => void;
  onOne: (p: Project) => void;
  onAllMade: () => void;
  onSomeMade: () => void;
}) {
  const settings = loadSettings()!;
  const [rows, setRows] = useState(() =>
    making.map((m) => {
      const source = sourceOf(m);
      return { making: m, source, name: source ? importName(source) : "", description: "", error: "" };
    }),
  );
  const [busy, setBusy] = useState(false);
  const single = making.length === 1;

  function make(m: Making, name: string, description: string): Promise<Project> {
    if (m.kind === "zip") return importProject(settings, name, description, "zip", m.file);
    if (m.kind === "folder")
      return bundleFolder(m.path).then((bundle) => importProject(settings, name, description, "bundle", bundle));
    return createProject(settings, name, description);
  }

  function update(index: number, fields: { name?: string; description?: string }) {
    setRows((now) => now.map((r, i) => (i === index ? { ...r, ...fields } : r)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const failed = [];
    for (const row of rows) {
      try {
        const project = await make(row.making, row.name.trim(), row.description.trim());
        if (single) return onOne(project);
      } catch (err) {
        failed.push({ ...row, error: errorMessage(err) });
      }
    }
    if (failed.length === 0) return onAllMade();
    if (failed.length < rows.length) onSomeMade();
    setRows(failed);
    setBusy(false);
  }

  const verb = making[0].kind === "new" ? "Create" : "Import";
  return (
    <form className="project-form" onSubmit={submit}>
      {rows.map((row, i) => (
        <fieldset key={row.source || i} className="project-form-row">
          {row.source && <p className="muted">Importing {row.source}, as it is (no template).</p>}
          <input
            autoFocus={i === 0}
            placeholder="Name"
            value={row.name}
            onChange={(e) => update(i, { name: e.target.value })}
          />
          <input
            placeholder="Description"
            value={row.description}
            onChange={(e) => update(i, { description: e.target.value })}
          />
          {row.error && <p className="error">{row.error}</p>}
        </fieldset>
      ))}
      <div className="new-buttons">
        <button type="submit" className="primary" disabled={busy || rows.some((r) => !r.name.trim())}>
          {busy ? `${verb === "Create" ? "Creating" : "Importing"}…` : rows.length > 1 ? `${verb} ${rows.length}` : verb}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function sourceOf(m: Making): string {
  return m.kind === "zip" ? m.file.name : m.kind === "folder" ? m.path : "";
}
