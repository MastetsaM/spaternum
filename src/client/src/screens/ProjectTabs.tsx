// PC: the project page's main area as tabs (projects_spec.md, Chat and Project page): Files (the
// project's files), one tab per open file (its name, with an X), and one per running chat as icons
// (a chat's number shows once there are several). New chat starts another chat next to the others;
// End chat ends one. Split shows the open file next to the one shown before it. Every chat tab
// stays mounted, so switching tabs doesn't detach it.

import { Columns2, ExternalLink, FileText, MessageSquare, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { loadSettings } from "../api/settings";
import { chatLabel, chatNumber, endChat, listChats, nextChat, remoteTitle } from "../projects/chats";
import { openChatWindow, showFolder } from "../projects/pc";
import { tabLabel } from "../projects/openFiles";
import type { Project } from "../projects/projects";
import { ChatTerminal } from "./ChatTerminal";

type FileTabs = {
  files: string[]; // the open files, one tab each
  file: string | null; // the one shown, from the address
  onShow: (path: string | null) => void; // null: the project's files
  onClose: (path: string) => void;
};

type Props = FileTabs & {
  project: Project;
  explorer: ReactNode; // the project's files, while no file is shown
  readerFor: (path: string) => ReactNode;
};

/** Files, then one tab per open file; on the PC in the tab row with the chats, on the phone on its own row. */
export function FileTabButtons({ files, file, onShow, onClose, active }: FileTabs & { active: boolean }) {
  return (
    <>
      <button className={active && !file ? "on" : ""} onClick={() => onShow(null)} title="Files" aria-label="Files">
        <FileText size={18} />
      </button>
      {files.map((p) => (
        <span key={p} className={`file-tab${active && file === p ? " on" : ""}`}>
          <button onClick={() => onShow(p)} title={p}>
            {tabLabel(p, files)}
          </button>
          <button className="file-tab-close" onClick={() => onClose(p)} title="Close" aria-label={`Close ${p}`}>
            <X size={14} />
          </button>
        </span>
      ))}
    </>
  );
}

export function ProjectTabs({ project, file, files, onShow, onClose, explorer, readerFor }: Props) {
  const { key: visit } = useLocation(); // new on every click, also on the file already open
  const folder = project.folder;
  const [chats, setChats] = useState<string[]>([]);
  const [tab, setTab] = useState<string>("files");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [state, setState] = useState("");
  const [split, setSplit] = useState<string | null>(null); // the file on the right, when split
  const before = useRef<string | null>(null); // the file shown before this one
  const shown = useRef<string | null>(file);
  if (shown.current !== file) {
    if (shown.current) before.current = shown.current;
    shown.current = file;
  }

  const byNumber = (list: string[]) => [...list].sort((a, b) => chatNumber(folder, a) - chatNumber(folder, b));

  // The chats already running, e.g. from before the app reloaded; open on the first unless a file was asked for
  useEffect(() => {
    let current = true;
    listChats(folder).then(
      (running) => {
        if (!current) return;
        setChats(byNumber(running));
        if (running.length && !file) setTab(byNumber(running)[0]);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [folder]);

  useEffect(() => {
    if (file) setTab("files");
  }, [file, visit]);

  useEffect(() => {
    setConfirmEnd(false);
    setState("");
  }, [tab]);

  function newChat() {
    const session = nextChat(folder, chats);
    setChats(byNumber([...chats, session]));
    setTab(session);
  }

  // A chat's attachment ended: see which chats still run, and leave a tab whose chat is gone
  async function refresh(session: string) {
    const running = await listChats(folder).catch(() => chats.filter((s) => s !== session));
    setChats(byNumber(running));
    setTab((t) => (t === session && !running.includes(session) ? (running[0] ?? "files") : t));
  }

  async function end(session: string) {
    setConfirmEnd(false);
    await endChat(folder, session).catch(() => {});
    await refresh(session);
  }

  async function popOut(session: string) {
    setState("Opening…");
    try {
      await openChatWindow(loadSettings()!, folder, session, remoteTitle(project.name, folder, session));
      setState("");
    } catch (e) {
      setState(`The window couldn't open: ${e}`);
    }
  }

  async function showInFolder() {
    setState("Opening…");
    try {
      await showFolder(loadSettings()!, folder, file ?? "");
      setState("");
    } catch (e) {
      setState(`The folder couldn't open: ${e}`);
    }
  }

  const chat = tab === "files" ? null : tab;
  // split only while its file is still open and isn't the one on the left
  const right = split && split !== file && files.includes(split) ? split : null;

  return (
    <div className="project-tabs">
      <div className="tab-bar">
        <FileTabButtons
          files={files}
          file={file}
          active={tab === "files"}
          onShow={(p) => {
            setTab("files");
            if (split && p === split) setSplit(file); // the right one moves left: swap them
            onShow(p);
          }}
          onClose={onClose}
        />
        {chats.map((s) => (
          <button
            key={s}
            className={tab === s ? "on" : ""}
            onClick={() => setTab(s)}
            title={chatLabel(folder, s)}
            aria-label={chatLabel(folder, s)}
          >
            <MessageSquare size={18} />
            {chats.length > 1 && <span>{chatNumber(folder, s)}</span>}
          </button>
        ))}
        <button onClick={newChat} title="New chat" aria-label="New chat">
          <Plus size={18} />
        </button>
        <div className="tab-actions">
          {chat ? (
            <>
              <button onClick={() => popOut(chat)} title="Open in a window" aria-label="Open in a window">
                <ExternalLink size={18} />
              </button>
              <button onClick={() => setConfirmEnd(true)} title="End chat" aria-label="End chat">
                <X size={18} />
              </button>
            </>
          ) : (
            <>
              <button onClick={showInFolder} title="Open the folder" aria-label="Open the folder">
                <ExternalLink size={18} />
              </button>
              {file && files.length > 1 && (
                <button
                  className={right ? "on" : ""}
                  onClick={() => setSplit(right ? null : (files.includes(before.current ?? "") && before.current !== file ? before.current : files.find((p) => p !== file)!))}
                  title={right ? "One file" : "Side by side"}
                  aria-label={right ? "One file" : "Side by side"}
                >
                  <Columns2 size={18} />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {chat && confirmEnd && (
        <p className="chat-actions">
          End {chatLabel(folder, chat)}? The conversation stays in Claude Code's /resume.{" "}
          <button className="danger" onClick={() => end(chat)}>
            End chat
          </button>{" "}
          <button onClick={() => setConfirmEnd(false)}>Cancel</button>
        </p>
      )}
      {!confirmEnd && state && <p className="chat-actions muted">{state}</p>}

      {tab === "files" && !file && explorer}
      {tab === "files" && file && !right && readerFor(file)}
      {tab === "files" && file && right && (
        <div className="split-files">
          <div>{readerFor(file)}</div>
          <div>{readerFor(right)}</div>
        </div>
      )}
      {chats.map((s) => (
        <ChatTerminal
          key={s}
          folder={folder}
          session={s}
          title={remoteTitle(project.name, folder, s)}
          visible={tab === s}
          onExit={() => refresh(s)}
        />
      ))}
    </div>
  );
}
