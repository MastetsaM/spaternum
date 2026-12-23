// One project (projects_spec.md, Project page): its files in the tool panel, the reader, status,
// Archive, and the chats (on the PC in tabs beside the reader, ProjectTabs). Online only. The header shows ← and the project's name; the tool panel
// holds the status with Archive beside it, and the files (Mihail, 2026-12-17).
// The Board tab (agile-dashboard_spec.md) is shown when the address has ?board=1: in ProjectTabs on the PC, and on
// the phone in the row with Files and the open file tabs.

import { ChevronDown, ChevronRight, FileText, Folder as FolderIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { loadSettings } from "../api/settings";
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
import { allFiles, closeTab, focusedFile, keepTabs, loadTabs, openTab, type Tabs } from "../projects/openFiles";
import { ProjectClient } from "./ProjectClient";
import { PhoneChat } from "./PhoneChat";
import { ProjectReader } from "./ProjectReader";
import { BoardTab } from "./BoardTab";
import { BoardTabButton, FileTabButtons, ProjectTabs } from "./ProjectTabs";

const ON_PHONE = RECORDS_HERE; // Android = the phone; the chat runs on the PC

export function ProjectScreen() {
  const settings = loadSettings()!;
  const { projectId } = useParams() as { projectId: string };
  const [search] = useSearchParams();
  const file = search.get("file");
  const board = search.get("board") === "1";
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [tree, setTree] = useState<TreeNode[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, redraw] = useState(0);
  const [tabs, setTabs] = useState(() => loadTabs(projectId)); // the open file tabs, and the sides on the PC

  // The address says which file is shown: it opens on the focused side, or shows where it is open
  useEffect(() => {
    const next = openTab(loadTabs(projectId), file);
    keepTabs(projectId, next);
    setTabs(next);
  }, [projectId, file]);

  const showFile = (path: string | null, replace = false) =>
    navigate(path ? `/projects/${projectId}?file=${encodeURIComponent(path)}` : `/projects/${projectId}`, { replace });
  // The Board tab, or back to the files (the focused file, if any). The PC replaces the address, like its tabs;
  // the phone adds to the history, like opening a file there, so Back returns to the files.
  const showBoard = (on: boolean) =>
    on ? navigate(`/projects/${projectId}?board=1`, { replace: !ON_PHONE }) : showFile(focusedFile(tabs), true);
  // A tab closed, moved or a side clicked: keep the tabs, and the address follows the focused side.
  // It replaces the address instead of adding to the history, so Back doesn't step through clicks.
  const changeTabs = (next: Tabs) => {
    keepTabs(projectId, next);
    setTabs(next);
    if (focusedFile(next) !== file) showFile(focusedFile(next), true);
  };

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
          <ProjectClient settings={settings} clientId={project.client_id} busy={busy} onPick={(id) => change({ client_id: id })} />
        </>
      )}
      <h3 className="panel-label">Files</h3>
      {fileTree}
    </>
  );

  const explorer = <div className="file-explorer">{fileTree}</div>;
  const readerFor = (path: string) => <ProjectReader key={path} projectId={projectId} path={path} />;
  const boardView = project && <BoardTab project={project} />;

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
              <div className="tab-bar">
                <FileTabButtons
                  files={allFiles(tabs)}
                  all={allFiles(tabs)}
                  shown={file}
                  active={!board}
                  afterFiles={<BoardTabButton on={board} onClick={() => !board && showBoard(true)} />}
                  onShow={showFile}
                  onClose={(p) => changeTabs(closeTab(tabs, p))}
                />
              </div>
              {board ? boardView : file ? readerFor(file) : explorer}
            </>
          ) : (
            <ProjectTabs
              project={project}
              file={file}
              board={board}
              onBoard={showBoard}
              boardView={boardView}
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

// Which folders are open, kept while the app runs
const openFolders = new Set<string>();

// href: where a file links to; the AI page passes its own (ai-menu_spec.md), a project links to its page
type TreeProps = { projectId: string; nodes: TreeNode[]; current: string | null; onToggle: () => void; href?: (path: string) => string };

export function FileTree({ projectId, nodes, current, onToggle, href = (p) => `/projects/${projectId}?file=${encodeURIComponent(p)}` }: TreeProps) {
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
            to={href(node.path)}
            className={node.path === current ? "active" : ""}
          >
            <FileText size={14} /> <span>{node.name}</span>
          </Link>
        </li>,
      ];
    });

  return <ul className="folder-tree notes-tree">{rows(nodes, 0)}</ul>;
}
