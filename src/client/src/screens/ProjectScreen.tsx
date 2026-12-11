// One project (projects_spec.md, Project page): its files in the tool panel, the reader, status,
// Archive, and the chat. Online only. The header says "Projects", like every section.

import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronDown, ChevronRight, File, FileText, Folder as FolderIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { loadSettings } from "../api/settings";
import { Layout } from "../layout/Layout";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { buildTree, fileKind, parentFolders, type TreeNode } from "../projects/files";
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
import { ProjectReader } from "./ProjectReader";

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

  useEffect(() => {
    let current = true;
    setError("");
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
    setBusy(true);
    try {
      setProject(await changeProject(settings, projectId, { status }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    setBusy(true);
    try {
      await archiveProject(settings, projectId);
      navigate("/projects", { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const tools = tree && (
    <>
      <h3 className="panel-label">Files</h3>
      <FileTree projectId={projectId} nodes={tree} current={file} />
    </>
  );

  return (
    <Layout title="Projects" tools={tools} showTools={file ?? undefined}>
      <p>
        <Link to="/projects">← All projects</Link>
      </p>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {!project && !error && <p className="muted">Loading…</p>}
      {project && (
        <>
          <h2 className="project-title">{project.name}</h2>
          {project.description && <p className="muted">{project.description}</p>}

          <div className="archive-filters">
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
          </div>

          <ProjectChat />

          {file ? (
            <ProjectReader projectId={projectId} path={file} />
          ) : (
            <p className="muted">Pick a file in the tool panel to read it.</p>
          )}

          <div className="project-archive">
            {!confirmArchive && (
              <button onClick={() => setConfirmArchive(true)} disabled={busy}>
                Archive
              </button>
            )}
            {confirmArchive && (
              <p>
                Archive "{project.name}"? It leaves every device; the files stay on the server.{" "}
                <button className="danger" onClick={archive} disabled={busy}>
                  Archive
                </button>{" "}
                <button onClick={() => setConfirmArchive(false)} disabled={busy}>
                  Cancel
                </button>
              </p>
            )}
          </div>
        </>
      )}
    </Layout>
  );
}

/** The chat runs on the PC; the phone reaches it through Claude Code's Remote Control. */
function ProjectChat() {
  if (!ON_PHONE) return null; // the PC's Open chat comes with track F
  return (
    <p className="project-chat">
      <span className="muted">Chat runs on the PC.</span>{" "}
      <button onClick={() => openUrl("https://claude.ai/code")}>Open Claude</button>
    </p>
  );
}

// Which folders are open, kept while the app runs
const openFolders = new Set<string>();

function FileTree({ projectId, nodes, current }: { projectId: string; nodes: TreeNode[]; current: string | null }) {
  const [, redraw] = useState(0);
  if (current) parentFolders(current).forEach((f) => openFolders.add(`${projectId}/${f}`));
  const toggle = (key: string) => {
    if (openFolders.has(key)) openFolders.delete(key);
    else openFolders.add(key);
    redraw((n) => n + 1);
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
      const opens = fileKind(node.path) !== null;
      return [
        <li key={node.path} style={{ paddingLeft: depth * 14 + 18 }}>
          {opens ? (
            <Link
              to={`/projects/${projectId}?file=${encodeURIComponent(node.path)}`}
              className={node.path === current ? "active" : ""}
            >
              <FileText size={14} /> <span>{node.name}</span>
            </Link>
          ) : (
            <a className="muted" title="Doesn't open here">
              <File size={14} /> <span>{node.name}</span>
            </a>
          )}
        </li>,
      ];
    });

  return <ul className="folder-tree notes-tree">{rows(nodes, 0)}</ul>;
}
