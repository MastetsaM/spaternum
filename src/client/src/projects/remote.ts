// The phone opens the PC's chats through Claude Code's Remote Control (projects_spec.md, Phone).
// The PC app reports which Remote Control session each running chat is (src-tauri/src/chats.rs,
// chat_links) to the server every 10 seconds; the phone's project page lists them, and each opens
// its own session in the Claude app. The phone can also ask for a new chat: the server hands the
// request to the PC with its next report, and the PC starts it in the background (chat_start).

import { invoke } from "@tauri-apps/api/core";
import { call } from "../api/client";
import type { components } from "../api/schema";
import { loadSettings, type Settings } from "../api/settings";
import { RECORDS_HERE } from "../notes/recordings/uploads";
import { AI_FOLDER, AI_NAME, listChats, nextChat, remoteTitle } from "./chats";
import { repoApi } from "./files";
import { gitHost } from "./pc";

export type ChatLinks = components["schemas"]["ChatLinks"];
type ChatLink = components["schemas"]["ChatLink"];
type ChatReport = components["schemas"]["ChatReport"];

const EVERY = 10 * 1000;
let started = false;

type MainChat = components["schemas"]["MainChat"];
type ChatReported = components["schemas"]["ChatReported"];

// The server's patterns for the report (src/server/spaternum/projects/models.py).
const FOLDER = /^[a-z0-9-]+$/;
const SESSION = /^spaternum-[a-z0-9-]+(_[0-9]+)?$/;
const MAIN_SESSION = /^spaternum-_ai(_[0-9]{1,4})?$/;
const REMOTE = /^session_[A-Za-z0-9]+$/;

/**
 * The PC's running chats, split for the report (ai-menu_spec.md): main chats (in the ai/ clone, folder AI_FOLDER) go in
 * `main`, the projects' stay in `chats`. The server refuses a main chat in `chats`, so they never mix.
 */
export function splitReport(links: ChatReport[]): { chats: ChatReport[]; main: MainChat[] } {
  const chats: ChatReport[] = [];
  const main: MainChat[] = [];
  for (const link of links) {
    // A chat the server's rules (models.py: Folder, Session, MainSession, Remote) would refuse is left out: one odd
    // hand-made tmux session would otherwise get the whole report refused (422) and the phone would lose every link.
    if (!REMOTE.test(link.remote)) continue;
    if (link.folder === AI_FOLDER) {
      if (MAIN_SESSION.test(link.session)) main.push({ session: link.session, remote: link.remote });
    } else if (FOLDER.test(link.folder) && SESSION.test(link.session)) chats.push(link);
  }
  return { chats, main };
}

/** PC: report the running chats now and every 10 seconds while the app runs, and start the ones the phone asked for. */
export function startChatReports() {
  if (RECORDS_HERE || started) return;
  started = true;
  const report = async () => {
    const settings = loadSettings();
    if (!settings) return;
    let answer: Partial<ChatReported>;
    try {
      const links = await invoke<ChatReport[]>("chat_links");
      answer = await call<Partial<ChatReported>>(settings, "/api/projects/chats", {
        method: "PUT",
        body: JSON.stringify(splitReport(links)),
      });
    } catch {
      return; // offline, or an older server without the route: the next round tries again
    }
    // Each start in its own try: one that fails (no tmux, no clone) doesn't stop the others
    for (const { folder, name } of answer.start ?? []) {
      try {
        const session = nextChat(folder, await listChats(folder));
        await invoke("chat_start", { host: gitHost(settings), folder, session, title: remoteTitle(name, folder, session) });
      } catch {
        // the phone's wait runs out and says so; the next ask tries again
      }
    }
    if (answer.start_main) {
      try {
        const session = nextChat(AI_FOLDER, await listChats(AI_FOLDER));
        await invoke("chat_start", {
          host: gitHost(settings),
          folder: AI_FOLDER,
          session,
          title: remoteTitle(AI_NAME, AI_FOLDER, session),
        });
      } catch {
        // as above
      }
    }
    // Remote Control connects a few seconds after the start: report again then, not in 10 s
    if (answer.start?.length || answer.start_main) setTimeout(report, 5000);
  };
  report();
  setInterval(report, EVERY);
}

export function getChatLinks(settings: Settings, projectId: string): Promise<ChatLinks> {
  return call(settings, `${repoApi(projectId)}/chats`);
}

/** Phone: ask the PC for a new chat in this project (or a main chat, for AI_ID). */
export function askNewChat(settings: Settings, projectId: string): Promise<unknown> {
  return call(settings, `${repoApi(projectId)}/chats/new`, { method: "POST" });
}

/** Where a Remote Control session opens: the Claude app takes the same link. */
export function remoteUrl(remote: string): string {
  return `https://claude.ai/code/${remote}`;
}

/** The PC hasn't reported for over a minute: its app is closed or it's off, so its chats may be gone and it can't start one. */
export function pcQuiet(reportedAt: string | null, now: number): boolean {
  return reportedAt === null || now - new Date(reportedAt).getTime() > 60 * 1000;
}

/**
 * The chat + asked for: one whose Remote Control session wasn't there before. Compared by session, not by tmux
 * name, because the PC reuses a free name ("…_2" again after chat 2 ended), and a stale list on the phone would
 * then never see the new chat.
 */
export function startedChat(before: ReadonlySet<string>, chats: ChatLink[]): ChatLink | undefined {
  return chats.find((c) => !before.has(c.remote));
}

/** Reads of the chats can overlap (a live event, back to the front, the + wait): only the last one asked is shown. */
export function latestOnly() {
  let last = 0;
  return { start: () => ++last, isLatest: (n: number) => n === last };
}
