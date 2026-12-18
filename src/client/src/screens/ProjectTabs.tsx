// PC: the project page's main area as tabs (projects_spec.md, Chat): Files (the reader) and one tab
// per running chat, all as icons (a chat's number shows once there are several). New chat starts another chat next to the others; End chat ends one. Every
// chat tab stays mounted, so switching tabs doesn't detach it.

import { ExternalLink, FileText, MessageSquare, Plus, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { loadSettings } from "../api/settings";
import { chatLabel, chatNumber, endChat, listChats, nextChat } from "../projects/chats";
import { openChatWindow } from "../projects/pc";
import type { Project } from "../projects/projects";
import { ChatTerminal } from "./ChatTerminal";

type Props = {
  project: Project;
  file: string | null; // a file picked in the tool panel opens the Files tab
  children: ReactNode; // the Files tab: the reader
};

export function ProjectTabs({ project, file, children }: Props) {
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
  }, [file]);

  useEffect(() => setConfirmEnd(false), [tab]);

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
      await openChatWindow(loadSettings()!, folder, session);
      setState("");
    } catch (e) {
      setState(`The window couldn't open: ${e}`);
    }
  }

  const chat = tab === "files" ? null : tab;

  return (
    <div className="project-tabs">
      <div className="tab-bar">
        <button className={tab === "files" ? "on" : ""} onClick={() => setTab("files")} title="Files" aria-label="Files">
          <FileText size={18} />
        </button>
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
        {chat && (
          <div className="tab-actions">
            <button onClick={() => popOut(chat)} title="Open in a window" aria-label="Open in a window">
              <ExternalLink size={18} />
            </button>
            <button onClick={() => setConfirmEnd(true)} title="End chat" aria-label="End chat">
              <X size={18} />
            </button>
          </div>
        )}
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
      {chat && !confirmEnd && state && <p className="chat-actions muted">{state}</p>}

      {tab === "files" && children}
      {chats.map((s) => (
        <ChatTerminal key={s} folder={folder} session={s} visible={tab === s} onExit={() => refresh(s)} />
      ))}
    </div>
  );
}
