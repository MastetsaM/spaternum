// The project page's chat row on the phone (projects_spec.md, Chat: Phone = remote). The chat runs on the PC
// (ProjectTabs there); the phone reaches it through Claude Code's Remote Control, in the Claude app: icons as on
// the PC, one per chat running there, each opening that chat's session; + asks the PC for a new chat and opens it
// once the PC has started it. The row reads the chats again on its own: on a chats event from the server's stream
// (or a reconnect), and when the app comes back to the front (e.g. back from the Claude app).

import { openUrl } from "@tauri-apps/plugin-opener";
import { LoaderCircle, MessageSquare, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadSettings } from "../api/settings";
import { chatLabel, chatNumber } from "../projects/chats";
import { errorMessage } from "../projects/projects";
import {
  askNewChat,
  getChatLinks,
  latestOnly,
  pcQuiet,
  remoteUrl,
  startedChat,
  type ChatLinks,
} from "../projects/remote";
import { onLive, touchesChats } from "../sync/live";

const WAIT = 60_000; // the PC picks the request up within 10 s, then Remote Control takes a few more
const POLL = 3000; // the stream's event usually comes first; this covers a missed one

export function PhoneChat({ projectId, folder }: { projectId: string; folder: string }) {
  const [links, setLinks] = useState<ChatLinks | null>(null);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const alive = useRef(true);
  const linksRef = useRef<ChatLinks | null>(null);
  const reads = useRef(latestOnly());

  useEffect(() => {
    alive.current = true; // again after React's development remount
    return () => void (alive.current = false);
  }, []);

  /** Read the chats and show them, unless a later read was asked meanwhile. Throws when the read fails. */
  const read = useCallback(async (): Promise<ChatLinks | null> => {
    const n = reads.current.start();
    const got = await getChatLinks(loadSettings()!, projectId);
    if (!alive.current || !reads.current.isLatest(n)) return null;
    linksRef.current = got;
    setLinks(got);
    return got;
  }, [projectId]);

  const refresh = useCallback(() => {
    setError("");
    read().catch((e) => alive.current && setError(errorMessage(e)));
  }, [read]);

  useEffect(() => {
    linksRef.current = null;
    setLinks(null);
    refresh();
    const stop = onLive((event) => touchesChats(event, projectId) && refresh());
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    // A backstop for a missed event (a phone's stream drops without notice): the PC reports every 10 s anyway
    const timer = setInterval(() => document.visibilityState === "visible" && read().catch(() => {}), 10_000);
    return () => {
      clearInterval(timer);
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId, refresh]);

  const chats = links?.chats ?? [];
  const quiet = links !== null && pcQuiet(links.reported_at, Date.now());

  const newChat = async () => {
    const settings = loadSettings()!;
    const before = new Set((linksRef.current?.chats ?? []).map((c) => c.remote));
    setWaiting(true);
    setError("");
    try {
      await askNewChat(settings, projectId);
      let failure: unknown = null;
      for (const until = Date.now() + WAIT; Date.now() < until && alive.current; ) {
        await new Promise((r) => setTimeout(r, POLL));
        if (!alive.current) return;
        // a failed read (e.g. the network still waking up after the app was in the back) is tried again
        failure = null;
        await read().catch((e) => void (failure = e));
        const started = startedChat(before, linksRef.current?.chats ?? []);
        if (started) {
          // shown in the row either way; opened only if Mihail is still on this page
          if (document.visibilityState === "visible") await openUrl(remoteUrl(started.remote));
          return;
        }
      }
      if (!alive.current) return;
      setError(
        failure
          ? errorMessage(failure)
          : "The PC didn't start the chat. A project's first chat waits on the PC for \"Trust this folder?\".",
      );
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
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
          <button onClick={refresh} title="Refresh" aria-label="Refresh">
            <RefreshCw size={18} />
          </button>
        </div>
      </div>
      {quiet && <p className="muted">The PC app is off: chats run there.</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
