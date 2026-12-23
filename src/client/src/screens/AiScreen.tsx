// The AI page (ai-menu_spec.md, ai-menu/03-client_spec.md): the main chats and the ai/ library, laid out like a project
// page with the project page's own pieces, given projectId = AI_ID and folder = AI_FOLDER: FileTree in the tool panel,
// ProjectReader, and the chats (ProjectTabs on the PC, PhoneChat on the phone). No status, client, archive or ← back.
// The tool panel adds New agent / New skill, and on the PC what the link step (ai_sync) did. The tree is read again on
// an "ai" files event, so an agent made on another device appears; on the PC that event also runs the link step again.
// The open-file plumbing is copied from ProjectScreen (not shared, so ProjectScreen stays untouched).

import { Bot, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { aiErrorMessage, aiSync, createAgent, createSkill, syncFailed, syncMessage, validName, type SyncLine } from "../ai/ai";
import { call } from "../api/client";
import { loadSettings } from "../api/settings";
import { Layout } from "../layout/Layout";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { AI_FOLDER, AI_NAME } from "../projects/chats";
import { AI_ID, buildTree, readFile, type TreeNode } from "../projects/files";
import { keepDraft } from "../projects/liveFile";
import { allFiles, closeTab, focusedFile, keepTabs, loadTabs, openTab, type Tabs } from "../projects/openFiles";
import type { TreeEntry } from "../projects/projects";
import { onLive } from "../sync/live";
import { useStatus } from "../sync/status";
import { PhoneChat } from "./PhoneChat";
import { FileTree } from "./ProjectScreen";
import { ProjectReader } from "./ProjectReader";
import { FileTabButtons, ProjectTabs } from "./ProjectTabs";

const ON_PHONE = RECORDS_HERE; // Android = the phone; the chats run on the PC
const AI_PROJECT = { folder: AI_FOLDER, name: AI_NAME };
const fileHref = (path: string) => `/ai?file=${encodeURIComponent(path)}`;

type Kind = "agent" | "skill";

export function AiScreen() {
  const settings = loadSettings()!;
  const [search] = useSearchParams();
  const file = search.get("file");
  const navigate = useNavigate();
  const { online } = useStatus();
  const [tree, setTree] = useState<TreeNode[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [, redraw] = useState(0);
  const [tabs, setTabs] = useState(() => loadTabs(AI_ID));
  const [syncLines, setSyncLines] = useState<SyncLine[] | null>(null);
  const [making, setMaking] = useState<Kind | null>(null); // the New agent / New skill row that is open
  const [name, setName] = useState("");
  const [makeError, setMakeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null); // made, but its text couldn't be read for the text box
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true; // again after React's development remount
    return () => void (alive.current = false);
  }, []);

  // The address says which file is shown: it opens on the focused side, or shows where it is open
  useEffect(() => {
    const next = openTab(loadTabs(AI_ID), file);
    keepTabs(AI_ID, next);
    setTabs(next);
  }, [file]);

  const showFile = (path: string | null, replace = false) => navigate(path ? fileHref(path) : "/ai", { replace });
  // A tab closed, moved or a side clicked: the address follows the focused side, replacing it (Back skips clicks)
  const changeTabs = (next: Tabs) => {
    keepTabs(AI_ID, next);
    setTabs(next);
    if (focusedFile(next) !== file) showFile(focusedFile(next), true);
  };

  // The tree. A failed read shows the server's words (e.g. no library on the server) with Retry; a tree already shown stays.
  const reads = useRef(0);
  const readTree = useCallback(async () => {
    const n = ++reads.current;
    try {
      const entries = await call<TreeEntry[]>(settings, "/api/ai/tree");
      if (!alive.current || n !== reads.current) return;
      setTree(buildTree(entries));
      setError("");
    } catch (e) {
      if (alive.current && n === reads.current) setError(aiErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    setError("");
    void readTree();
  }, [attempt]);

  // PC: the link step, one at a time; an ask during a run makes one more run after it
  const syncing = useRef(false);
  const syncAgain = useRef(false);
  const runSync = useCallback(async () => {
    if (ON_PHONE) return;
    if (syncing.current) {
      syncAgain.current = true;
      return;
    }
    syncing.current = true;
    try {
      do {
        syncAgain.current = false;
        let lines: SyncLine[];
        try {
          lines = syncMessage(await aiSync(settings));
        } catch (e) {
          lines = [syncFailed(e)];
        }
        if (alive.current) setSyncLines(lines);
      } while (syncAgain.current && alive.current);
    } finally {
      syncing.current = false;
    }
  }, []);

  useEffect(() => {
    void runSync();
    return onLive((event) => {
      if (event.type === "reconnect") void readTree();
      else if (event.type === "files" && event.project === AI_ID) {
        void readTree();
        void runSync();
      }
    });
  }, []);

  const openRow = (kind: Kind) => {
    setMaking(kind);
    setName("");
    setMakeError("");
  };
  const closeRow = () => {
    setMaking(null);
    setMakeError("");
  };

  async function create() {
    if (!making || busy) return;
    const reason = validName(name);
    if (reason) return setMakeError(reason);
    setBusy(true);
    setMakeError("");
    try {
      const item = await (making === "agent" ? createAgent : createSkill)(settings, name.trim());
      // Open it already in the text box: the reader picks up a kept draft. If the read fails it opens to read.
      let ready = false;
      try {
        const r = await readFile(settings, AI_ID, item.path);
        const text = (await r.text()).replace(/\r\n/g, "\n");
        keepDraft(AI_ID, item.path, text, r.headers.get("X-Version") ?? item.version);
        ready = true;
      } catch {
        // shown below: "Made. Press ✎ to edit."
      }
      if (!alive.current) return;
      setMade(ready ? null : item.path);
      setMaking(null);
      void readTree();
      navigate(fileHref(item.path));
    } catch (e) {
      if (alive.current) setMakeError(aiErrorMessage(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") void create();
    else if (e.key === "Escape") closeRow();
  };

  const fileTree = tree && (
    <FileTree projectId={AI_ID} nodes={tree} current={file} href={fileHref} onToggle={() => redraw((n) => n + 1)} />
  );

  const tools = (
    <>
      <div className="ai-new">
        <button className={making === "agent" ? "on" : ""} onClick={() => openRow("agent")} disabled={busy || !online}>
          <Bot size={15} /> New agent
        </button>
        <button className={making === "skill" ? "on" : ""} onClick={() => openRow("skill")} disabled={busy || !online}>
          <Sparkles size={15} /> New skill
        </button>
      </div>
      {making && (
        <div className="ai-new-row">
          <input
            autoFocus
            value={name}
            placeholder={making === "agent" ? "agent-name" : "skill-name"}
            aria-label={making === "agent" ? "New agent's name" : "New skill's name"}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={onKey}
            disabled={busy}
          />
          <button onClick={() => void create()} disabled={busy || !online}>
            Create
          </button>
          <button onClick={closeRow} disabled={busy}>
            Cancel
          </button>
          {makeError && <p className="error">{makeError}</p>}
        </div>
      )}
      <h3 className="panel-label">Files</h3>
      {fileTree ?? (!error && <p className="muted">Loading…</p>)}
      {!ON_PHONE && (
        <div className="ai-sync">
          <h3 className="panel-label">This PC</h3>
          {syncLines ? (
            syncLines.map((l, i) => (
              <p key={i} className={l.error ? "error" : "muted"}>
                {l.text}
              </p>
            ))
          ) : (
            <p className="muted">Linking agents and skills…</p>
          )}
        </div>
      )}
    </>
  );

  const explorer = <div className="file-explorer">{fileTree ?? (!error && <p className="muted">Loading…</p>)}</div>;
  const readerFor = (path: string) => (
    <>
      {path === made && <p className="muted">Made. Press ✎ to edit.</p>}
      <ProjectReader key={path} projectId={AI_ID} path={path} />
    </>
  );

  return (
    <Layout title="AI" tools={tools} showTools={file ?? undefined}>
      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {ON_PHONE ? (
        <>
          <PhoneChat projectId={AI_ID} folder={AI_FOLDER} />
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
          {file ? readerFor(file) : explorer}
        </>
      ) : (
        <ProjectTabs
          project={AI_PROJECT}
          file={file}
          tabs={tabs}
          onShow={showFile}
          onChange={changeTabs}
          explorer={explorer}
          readerFor={readerFor}
        />
      )}
    </Layout>
  );
}
