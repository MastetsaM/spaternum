// PC: the project page's main area as tabs (projects_spec.md, Chat and Project page): Files (the
// project's files), one tab per open file (its name, with an X), and one per running chat as icons
// (a chat's number shows once there are several). New chat starts another chat next to the others;
// End chat ends one. Side by side splits the files in two, as in code editors: each side has its own
// tab row, and each tab can move to the other side (the rules are in projects/openFiles.ts). Every
// chat tab stays mounted, so switching tabs doesn't detach it.
// Board (agile-dashboard_spec.md) sits right after Files; the address says it is shown (?board=1), so All boards
// and Back can link to it. Choosing a file, Files or a chat leaves it.

import { ArrowLeft, ArrowRight, Columns2, ExternalLink, FileText, MessageSquare, Plus, SquareKanban, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useLocation } from "react-router";
import { loadSettings } from "../api/settings";
import { chatLabel, chatNumber, endChat, listChats, nextChat, remoteTitle } from "../projects/chats";
import { openChatWindow, showFolder } from "../projects/pc";
import {
  allFiles,
  canMove,
  canSplit,
  closeTab,
  focusSide,
  isSplit,
  moveTab,
  tabLabel,
  toggleSplit,
  type Side,
  type Tabs,
} from "../projects/openFiles";
import type { Project } from "../projects/projects";
import { ChatTerminal } from "./ChatTerminal";

type FileTabs = {
  files: string[]; // this row's open files, one tab each
  all: string[]; // every open file, for the labels
  shown: string | null; // the one this row shows; null: the project's files
  active: boolean; // the files are on screen (not a chat)
  onShow: (path: string | null) => void; // null: the project's files
  onClose: (path: string) => void;
  noFilesTab?: boolean; // the Files tab sits elsewhere (split: in the top row)
  afterFiles?: ReactNode; // right after the Files tab: the Board tab
  move?: { side: Side; can: (path: string) => boolean; onMove: (path: string) => void };
};

type Props = {
  project: Pick<Project, "folder" | "name">; // the AI page passes { folder: AI_FOLDER, name: AI_NAME } (ai-menu_spec.md)
  file: string | null; // the one shown on the focused side, from the address
  // The Board tab, only when boardView is given (the AI page has none)
  board?: boolean; // the Board tab is shown, from the address (?board=1)
  onBoard?: (on: boolean) => void; // sets the address: ?board=1, or back to the files
  boardView?: ReactNode;
  tabs: Tabs;
  onShow: (path: string | null) => void; // sets the address
  onChange: (tabs: Tabs) => void; // a tab closed or moved, a side clicked or split
  explorer: ReactNode; // the project's files, while no file is shown
  readerFor: (path: string) => ReactNode;
};

/** Files, then one tab per open file; on the PC in the tab row with the chats (or a side's own row), on the phone on its own row. */
/** The Board tab's button, on the PC and the phone. */
export function BoardTabButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button className={on ? "on" : ""} onClick={onClick} title="Board" aria-label="Board">
      <SquareKanban size={18} />
    </button>
  );
}

export function FileTabButtons({ files, all, shown, active, onShow, onClose, noFilesTab, afterFiles, move }: FileTabs) {
  const moveLabel = move?.side === "right" ? "Move to the left side" : "Move to the right side";
  return (
    <>
      {!noFilesTab && (
        <button className={active && !shown ? "on" : ""} onClick={() => onShow(null)} title="Files" aria-label="Files">
          <FileText size={18} />
        </button>
      )}
      {afterFiles}
      {files.map((p) => (
        <span key={p} className={`file-tab${active && shown === p ? " on" : ""}`}>
          <button onClick={() => onShow(p)} title={p}>
            {tabLabel(p, all)}
          </button>
          {move?.can(p) && (
            <button
              className="file-tab-move"
              onClick={() => move.onMove(p)}
              title={moveLabel}
              aria-label={`${moveLabel}: ${p}`}
            >
              {move.side === "right" ? <ArrowLeft size={14} /> : <ArrowRight size={14} />}
            </button>
          )}
          <button className="file-tab-close" onClick={() => onClose(p)} title="Close" aria-label={`Close ${p}`}>
            <X size={14} />
          </button>
        </span>
      ))}
    </>
  );
}

export function ProjectTabs({ project, file, board = false, onBoard = () => {}, boardView, tabs, onShow, onChange, explorer, readerFor }: Props) {
  const hasBoard = boardView !== undefined;
  const { key: visit } = useLocation(); // new on every click, also on the file already open
  const folder = project.folder;
  const [chats, setChats] = useState<string[]>([]);
  const [tab, setTab] = useState<string>("files");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [state, setState] = useState("");

  const byNumber = (list: string[]) => [...list].sort((a, b) => chatNumber(folder, a) - chatNumber(folder, b));

  // The chats already running, e.g. from before the app reloaded; open on the first unless a file was asked for
  useEffect(() => {
    let current = true;
    listChats(folder).then(
      (running) => {
        if (!current) return;
        setChats(byNumber(running));
        if (running.length && !file && !board) setTab(byNumber(running)[0]);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [folder]);

  // Chats started or ended elsewhere (from the phone, in a terminal window): tmux is asked every 3 s while the app
  // is in front. A chat just made here with + counts as running until tmux has it, so it isn't taken away.
  const pending = useRef(new Set<string>());
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      listChats(folder).then(
        (running) => {
          running.forEach((s) => pending.current.delete(s));
          const next = byNumber([...new Set([...running, ...pending.current])]);
          setChats((old) => (old.join("\n") === next.join("\n") ? old : next));
          setTab((t) => (isChat(t) && !next.includes(t) ? (next[0] ?? "files") : t));
        },
        () => {},
      );
    }, 3000);
    return () => clearInterval(timer);
  }, [folder]);

  useEffect(() => {
    if (file) setTab("files");
  }, [file, visit]);

  // The address decides the Board tab: ?board=1 shows it; Back to an address without it leaves it
  useEffect(() => {
    if (board) setTab("board");
    else setTab((t) => (t === "board" ? "files" : t));
  }, [board, visit]);

  // Leaving the Board tab for a chat takes ?board=1 out of the address
  const showChat = (session: string) => {
    setTab(session);
    if (board) onBoard(false);
  };

  useEffect(() => {
    setConfirmEnd(false);
    setState("");
  }, [tab]);

  function newChat() {
    const session = nextChat(folder, chats);
    pending.current.add(session);
    setChats(byNumber([...chats, session]));
    showChat(session);
  }

  // A chat's attachment ended: see which chats still run, and leave a tab whose chat is gone
  async function refresh(session: string) {
    const running = await listChats(folder).catch(() => chats.filter((s) => s !== session));
    setChats(byNumber(running));
    setTab((t) => (t === session && !running.includes(session) ? (running[0] ?? "files") : t));
  }

  async function end(session: string) {
    setConfirmEnd(false);
    pending.current.delete(session);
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

  const chat = isChat(tab) ? tab : null;
  const split = isSplit(tabs);
  const all = allFiles(tabs);

  // One side's file tabs; a tab moves to the other side
  const sideTabs = (side: Side, noFilesTab: boolean) => (
    <FileTabButtons
      files={tabs[side]}
      all={all}
      shown={tabs.shown[side]}
      active={tab === "files"}
      noFilesTab={noFilesTab}
      afterFiles={noFilesTab ? undefined : boardButton}
      onShow={(p) => {
        setTab("files");
        onShow(p);
      }}
      onClose={(p) => onChange(closeTab(tabs, p))}
      move={{ side, can: (p) => canMove(tabs, p), onMove: (p) => onChange(moveTab(tabs, p)) }}
    />
  );

  const boardButton = hasBoard ? <BoardTabButton on={tab === "board"} onClick={() => onBoard(true)} /> : undefined;

  // A click on a side focuses it; clicks on its tabs set the address themselves
  const focusOn = (side: Side) => (e: MouseEvent) => {
    if (tabs.focus !== side && !(e.target as Element).closest(".tab-bar")) onChange(focusSide(tabs, side));
  };

  return (
    <div className="project-tabs">
      <div className="tab-bar">
        {split ? (
          <button
            className={tab === "files" && !tabs.shown.left ? "on" : ""}
            // from a chat, back to the two sides; on them, the project's files on the left
            onClick={() => (tab === "files" ? onShow(null) : board ? onBoard(false) : setTab("files"))}
            title="Files"
            aria-label="Files"
          >
            <FileText size={18} />
          </button>
        ) : (
          sideTabs("left", false)
        )}
        {split && boardButton}
        {chats.map((s) => (
          <button
            key={s}
            className={tab === s ? "on" : ""}
            onClick={() => showChat(s)}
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
          ) : tab === "board" ? null : (
            <>
              <button onClick={showInFolder} title="Open the folder" aria-label="Open the folder">
                <ExternalLink size={18} />
              </button>
              {canSplit(tabs) && (
                <button
                  className={split ? "on" : ""}
                  onClick={() => onChange(toggleSplit(tabs))}
                  title={split ? "One side" : "Side by side"}
                  aria-label={split ? "One side" : "Side by side"}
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

      {tab === "board" && boardView}
      {tab === "files" && !split && (file ? readerFor(file) : explorer)}
      {tab === "files" && split && (
        <div className="split-files">
          {(["left", "right"] as const).map((side) => (
            <div
              key={side}
              className={`split-side${tabs.focus === side ? " focused" : ""}`}
              onMouseDown={focusOn(side)}
            >
              <div className="tab-bar">{sideTabs(side, true)}</div>
              {tabs.shown[side] ? readerFor(tabs.shown[side]) : explorer}
            </div>
          ))}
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

/** A chat's tab, not Files or Board. */
function isChat(tab: string): boolean {
  return tab !== "files" && tab !== "board";
}
