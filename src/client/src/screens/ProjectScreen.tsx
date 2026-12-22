// One project (projects_spec.md, Project page): its files in the tool panel, the reader, status,
// Archive, and the chats (on the PC in tabs beside the reader, ProjectTabs). Online only. The header shows ← and the project's name; the tool panel
// holds the status with Archive beside it, and the files (Mihail, 2026-12-17).

import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronDown, ChevronRight, ExternalLink, FileText, Folder as FolderIcon, LoaderCircle, MessageSquare, Plus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { loadSettings } from "../api/settings";
import { clientName, listClients, type Client } from "../clients/clients";
import { Layout } from "../layout/Layout";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { buildTree, parentFolders, type TreeNode } from "../projects/files";
import {
  archiveProject,
  changeProject,
  errorMessage,
  getProject,
  STATUSES,
  type Project,
  type Status,
  type TreeEntry,
} from "../projects/projects";
import { call } from "../api/client";
import { cloneState, removeClone } from "../projects/pc";
import { chatLabel, chatNumber } from "../projects/chats";
import { askNewChat, getChatLinks, pcQuiet, remoteUrl, type ChatLinks } from "../projects/remote";
import { allFiles, closeTab, focusedFile, keepTabs, loadTabs, openTab, type Tabs } from "../projects/openFiles";
import { ProjectReader } from "./ProjectReader";
import { FileTabButtons, ProjectTabs } from "./ProjectTabs";

const ON_PHONE = RECORDS_HERE; // Android = the phone; the chat runs on the PC

export function ProjectScreen() {
  const settings = loadSettings()!;
  const { projectId } = useParams() as { projectId: string };
  const [search] = useSearchParams();
  const file = search.get("file");
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [tree, setTree] = useState<TreeNode[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, redraw] = useState(0);
  const [clients, setClients] = useState<Client[]>([]);
  const [tabs, setTabs] = useState(() => loadTabs(projectId)); // the open file tabs, and the sides on the PC

  // The address says which file is shown: it opens on the focused side, or shows where it is open
  useEffect(() => {
    const next = openTab(loadTabs(projectId), file);
    keepTabs(projectId, next);
    setTabs(next);
  }, [projectId, file]);

  const showFile = (path: string | null) =>
    navigate(path ? `/projects/${projectId}?file=${encodeURIComponent(path)}` : `/projects/${projectId}`);
  // A tab closed, moved or a side clicked: keep the tabs, and the address follows the focused side
  const changeTabs = (next: Tabs) => {
    keepTabs(projectId, next);
    setTabs(next);
    if (focusedFile(next) !== file) showFile(focusedFile(next));
  };

  useEffect(() => {
    let current = true;
    setError("");
    listClients(settings).then((c) => current && setClients(c), () => {});
    Promise.all([
      getProject(settings, projectId),
      call<TreeEntry[]>(settings, `/api/projects/${projectId}/tree`),
    ]).then(
      ([p, entries]) => {
        if (!current) return;
        setProject(p);
        setTree(buildTree(entries));
      },
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [projectId, attempt]);

  async function setStatus(status: Status) {
    change({ status });
  }

  async function change(fields: Parameters<typeof changeProject>[2]) {
    setBusy(true);
    try {
      setProject(await changeProject(settings, projectId, fields));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    setBusy(true);
    try {
      // The PC never deletes a clone with unpushed changes, so it isn't archived until they're pushed
      if (!ON_PHONE && (await cloneState(project!.folder)) === "unpushed") {
        setError(`This PC has changes in "${project!.name}" that aren't on the server. Push them first.`);
        setConfirmArchive(false);
        setBusy(false);
        return;
      }
      await archiveProject(settings, projectId);
      if (!ON_PHONE) await removeClone(project!.folder);
      navigate("/projects", { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  // In the tool panel, and in the main area while no file is open; both show the same open folders
  const fileTree = tree && (
    <FileTree projectId={projectId} nodes={tree} current={file} onToggle={() => redraw((n) => n + 1)} />
  );

  const tools = (project || tree) && (
    <>
      {project && (
        <>
          <h3 className="panel-label">Status</h3>
          <div className="archive-filters project-status">
            {STATUSES.map((s) => (
              <button
                key={s.status}
                className={s.status === project.status ? "on" : ""}
                disabled={busy}
                onClick={() => s.status !== project.status && setStatus(s.status)}
              >
                {s.label}
              </button>
            ))}
            {!confirmArchive && (
              <button className="project-archive" onClick={() => setConfirmArchive(true)} disabled={busy}>
                Archive
              </button>
            )}
          </div>
          {confirmArchive && (
            <p className="project-archive-confirm">
              Archive "{project.name}"? It leaves every device; the files stay on the server.{" "}
              <button className="danger" onClick={archive} disabled={busy}>
                Archive
              </button>{" "}
              <button onClick={() => setConfirmArchive(false)} disabled={busy}>
                Cancel
              </button>
            </p>
          )}
        </>
      )}
      {project && (
        <>
          <h3 className="panel-label">Client</h3>
          <div className="project-client">
            <select
              value={project.client_id ?? ""}
              disabled={busy}
              onChange={(e) => change({ client_id: e.target.value || null })}
              aria-label="Client"
            >
              <option value="">None</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {project.client_id && !clients.some((c) => c.id === project.client_id) && (
                <option value={project.client_id}>{clientName(project.client_id, clients)}</option>
              )}
            </select>
            {project.client_id && clients.some((c) => c.id === project.client_id) && (
              <Link to={`/clients/${project.client_id}`} title="Open the client" aria-label="Open the client">
                <ExternalLink size={16} />
              </Link>
            )}
            <Link to="/clients" className="muted">
              All clients
            </Link>
          </div>
        </>
      )}
      <h3 className="panel-label">Files</h3>
      {fileTree}
    </>
  );

  const explorer = <div className="file-explorer">{fileTree}</div>;
  const readerFor = (path: string) => <ProjectReader key={path} projectId={projectId} path={path} />;

  return (
    <Layout title={project?.name ?? "Projects"} back="/projects" tools={tools} showTools={file ?? undefined}>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!project && !error && <p className="muted">Loading…</p>}
      {project && (
        <>
          {project.description && <p className="muted">{project.description}</p>}

          {ON_PHONE ? (
            <>
              <PhoneChat projectId={project.id} folder={project.folder} />
              {allFiles(tabs).length > 0 && (
                <div className="tab-bar">
                  <FileTabButtons
                    files={allFiles(tabs)}
                    all={allFiles(tabs)}
                    shown={file}
                    active
                    onShow={showFile}
                    onClose={(p) => changeTabs(closeTab(tabs, p))}
                  />
                </div>
              )}
              {file ? readerFor(file) : explorer}
            </>
          ) : (
            <ProjectTabs
              project={project}
              file={file}
              tabs={tabs}
              onShow={showFile}
              onChange={changeTabs}
              explorer={explorer}
              readerFor={readerFor}
            />
          )}
        </>
      )}
    </Layout>
  );
}

/**
 * The chat runs on the PC (ProjectTabs there). The phone reaches it through Claude Code's Remote
 * Control, in the Claude app: icons as on the PC, one per chat running there, each opening that
 * chat's session; + asks the PC for a new chat and opens it once the PC has started it.
 */
function PhoneChat({ projectId, folder }: { projectId: string; folder: string }) {
  const [links, setLinks] = useState<ChatLinks | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; // again after React's development remount
    return () => void (alive.current = false);
  }, []);

  useEffect(() => {
    let current = true;
    setError("");
    getChatLinks(loadSettings()!, projectId)
      .then((l) => current && setLinks(l))
      .catch((e) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId, attempt]);

  const chats = links?.chats ?? [];
  const quiet = links !== null && pcQuiet(links.reported_at, Date.now());

  const newChat = async () => {
    const settings = loadSettings()!;
    const before = new Set(chats.map((c) => c.session));
    setWaiting(true);
    setError("");
    try {
      await askNewChat(settings, projectId);
      // the PC picks it up within 10 s, then Remote Control takes a few more
      for (const until = Date.now() + 60_000; Date.now() < until && alive.current; ) {
        await new Promise((r) => setTimeout(r, 3000));
        const now = await getChatLinks(settings, projectId);
        if (!alive.current) return;
        setLinks(now);
        const started = now.chats.find((c) => !before.has(c.session));
        if (started) return void openUrl(remoteUrl(started.remote));
      }
      setError("The PC didn't start the chat. A project's first chat waits on the PC for \"Trust this folder?\".");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      if (alive.current) setWaiting(false);
    }
  };

  return (
    <div className="project-chat">
      <div className="tab-bar">
        {chats.map((c) => (
          <button
            key={c.session}
            onClick={() => openUrl(remoteUrl(c.remote))}
            title={chatLabel(folder, c.session)}
            aria-label={chatLabel(folder, c.session)}
          >
            <MessageSquare size={18} />
            {chats.length > 1 && <span>{chatNumber(folder, c.session)}</span>}
          </button>
        ))}
        <button onClick={newChat} disabled={waiting || quiet} title="New chat" aria-label="New chat">
          {waiting ? <LoaderCircle size={18} className="spin" /> : <Plus size={18} />}
        </button>
        <div className="tab-actions">
          <button onClick={() => setAttempt((n) => n + 1)} title="Refresh" aria-label="Refresh">
            <RefreshCw size={18} />
          </button>
        </div>
      </div>
      {quiet && <p className="muted">The PC app is off: chats run there.</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// Which folders are open, kept while the app runs
const openFolders = new Set<string>();

type TreeProps = { projectId: string; nodes: TreeNode[]; current: string | null; onToggle: () => void };

function FileTree({ projectId, nodes, current, onToggle }: TreeProps) {
  if (current) parentFolders(current).forEach((f) => openFolders.add(`${projectId}/${f}`));
  const toggle = (key: string) => {
    if (openFolders.has(key)) openFolders.delete(key);
    else openFolders.add(key);
    onToggle();
  };

  const rows = (list: TreeNode[], depth: number): ReactNode[] =>
    list.flatMap((node) => {
      if (node.kind === "folder") {
        const key = `${projectId}/${node.path}`;
        const open = openFolders.has(key);
        return [
          <li key={node.path} style={{ paddingLeft: depth * 14 }} className="tree-folder">
            <button className="icon" onClick={() => toggle(key)} aria-label={open ? "Close folder" : "Open folder"}>
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            <a onClick={() => toggle(key)}>
              <FolderIcon size={15} /> <span>{node.name}</span>
            </a>
          </li>,
          ...(open ? rows(node.children, depth + 1) : []),
        ];
      }
      return [
        <li key={node.path} style={{ paddingLeft: depth * 14 + 18 }}>
          <Link
            to={`/projects/${projectId}?file=${encodeURIComponent(node.path)}`}
            className={node.path === current ? "active" : ""}
          >
            <FileText size={14} /> <span>{node.name}</span>
          </Link>
        </li>,
      ];
    });

  return <ul className="folder-tree notes-tree">{rows(nodes, 0)}</ul>;
}
