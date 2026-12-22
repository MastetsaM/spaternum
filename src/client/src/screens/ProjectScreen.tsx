// One project (projects_spec.md, Project page): its files in the tool panel, the reader, status,
// Archive, and the chats (on the PC in tabs beside the reader, ProjectTabs). Online only. The header shows ← and the project's name; the tool panel
// holds the status with Archive beside it, and the files (Mihail, 2026-12-17).

import { ChevronDown, ChevronRight, ExternalLink, FileText, Folder as FolderIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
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
import { addFile, closeFile, openFiles } from "../projects/openFiles";
import { PhoneChat } from "./PhoneChat";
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
  const [files, setFiles] = useState(() => openFiles(projectId)); // the open file tabs

  useEffect(() => {
    setFiles(file ? addFile(projectId, file) : openFiles(projectId));
  }, [projectId, file]);

  const showFile = (path: string | null) =>
    navigate(path ? `/projects/${projectId}?file=${encodeURIComponent(path)}` : `/projects/${projectId}`);
  const closeTab = (path: string) => {
    const closed = closeFile(projectId, path, file);
    setFiles(closed.files);
    if (closed.show !== file) showFile(closed.show);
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
              {files.length > 0 && (
                <div className="tab-bar">
                  <FileTabButtons files={files} file={file} active onShow={showFile} onClose={closeTab} />
                </div>
              )}
              {file ? readerFor(file) : explorer}
            </>
          ) : (
            <ProjectTabs
              project={project}
              file={file}
              files={files}
              onShow={showFile}
              onClose={closeTab}
              explorer={explorer}
              readerFor={readerFor}
            />
          )}
        </>
      )}
    </Layout>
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
