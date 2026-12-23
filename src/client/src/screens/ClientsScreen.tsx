// The Clients section, minimal for now (clients_spec.md): a list with New client, and a page per
// client with its name, notes, linked projects and Archive; an archived client's page is read-only,
// with a link to the Archive page. Online only, like Projects.

import { Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { loadSettings } from "../api/settings";
import { archiveClient, changeClient, clientHref, clientLabel, createClient, getClient, listClients, type Client } from "../clients/clients";
import { formatDateTime } from "../archive/archive";
import { Layout } from "../layout/Layout";
import { errorMessage, listProjects, statusLabel, type Project } from "../projects/projects";
import { ClientMoney } from "./money/ClientMoney";

export function ClientsScreen() {
  const settings = loadSettings()!;
  const navigate = useNavigate();
  const [clients, setClients] = useState<Client[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setError("");
    listClients(settings).then(
      (list) => current && setClients(list),
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const made = await createClient(settings, name.trim());
      navigate(`/clients/${made.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Layout title="Clients">
      {!adding ? (
        <div className="new-buttons">
          <button onClick={() => setAdding(true)}>
            <Plus size={16} /> New client
          </button>
        </div>
      ) : (
        <form className="project-form" onSubmit={add}>
          <input autoFocus placeholder="Client name" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="new-buttons">
            <button type="submit" className="primary" disabled={busy || !name.trim()}>
              Create
            </button>
            <button type="button" onClick={() => setAdding(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {clients === null && !error && <p className="muted">Loading…</p>}
      {clients?.length === 0 && <p className="muted">No clients yet.</p>}
      {clients && clients.length > 0 && (
        <ul className="project-grid">
          {clients.map((c) => (
            <li key={c.id}>
              <Link to={`/clients/${c.id}`}>
                <div className="project-name">{c.name}</div>
                {c.notes && <div className="muted client-notes">{c.notes}</div>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}

export function ClientScreen() {
  const settings = loadSettings()!;
  const { clientId } = useParams() as { clientId: string };
  const navigate = useNavigate();
  const [client, setClient] = useState<Client | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    let current = true;
    setError("");
    Promise.all([getClient(settings, clientId), listProjects(settings)]).then(
      ([c, all]) => {
        if (!current) return;
        setClient(c);
        setName(c.name);
        setNotes(c.notes);
        setProjects(all.filter((p) => p.client_id === c.id));
      },
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [clientId, attempt]);

  async function save() {
    setBusy(true);
    try {
      const saved = await changeClient(settings, clientId, { name: name.trim(), notes });
      setClient(saved);
      setName(saved.name);
      setNotes(saved.notes);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    setBusy(true);
    try {
      await archiveClient(settings, clientId);
      navigate("/clients", { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const projectList = (
    <>
      <h3 className="panel-label">Projects</h3>
      {projects.length === 0 && <p className="muted">No projects linked. Pick this client on a project's page.</p>}
      <ul className="client-projects">
        {projects.map((p) => (
          <li key={p.id}>
            <Link to={`/projects/${p.id}`}>{p.name}</Link> <span className="muted">{statusLabel(p.status)}</span>
          </li>
        ))}
      </ul>
      <ClientMoney clientId={clientId} />
    </>
  );
  const changed = client !== null && (name.trim() !== client.name || notes !== client.notes);
  return (
    <Layout title={client ? clientLabel(client) : "Client"} back="/clients">
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!client && !error && <p className="muted">Loading…</p>}
      {client?.archived_at && (
        <div className="project-form">
          <p className="muted">
            Archived {formatDateTime(client.archived_at)}. Restore it from the{" "}
            <Link to={clientHref(client)}>Archive</Link> to change it.
          </p>
          <h3 className="panel-label">Notes</h3>
          <p className="client-notes-read">{client.notes || <span className="muted">No notes.</span>}</p>
          {projectList}
        </div>
      )}
      {client && !client.archived_at && (
        <div className="project-form">
          <label className="panel-label" htmlFor="client-name">
            Name
          </label>
          <input id="client-name" value={name} onChange={(e) => setName(e.target.value)} />
          <label className="panel-label" htmlFor="client-notes">
            Notes
          </label>
          <textarea id="client-notes" rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="new-buttons">
            <button className="primary" onClick={save} disabled={busy || !changed || !name.trim()}>
              Save
            </button>
            {!confirmArchive && (
              <button onClick={() => setConfirmArchive(true)} disabled={busy}>
                Archive
              </button>
            )}
          </div>
          {confirmArchive && (
            <p>
              Archive "{client.name}"? Its projects keep the link, and restoring it brings it back.{" "}
              <button className="danger" onClick={archive} disabled={busy}>
                Archive
              </button>{" "}
              <button onClick={() => setConfirmArchive(false)} disabled={busy}>
                Cancel
              </button>
            </p>
          )}
          {projectList}
        </div>
      )}
    </Layout>
  );
}
