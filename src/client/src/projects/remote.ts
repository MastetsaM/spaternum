// The phone opens the PC's chats through Claude Code's Remote Control (projects_spec.md, Phone).
// The PC app reports which Remote Control session each running chat is (src-tauri/src/chats.rs,
// chat_links) to the server every 30 seconds; the phone's project page lists them, and each opens
// its own session in the Claude app.

import { invoke } from "@tauri-apps/api/core";
import { call } from "../api/client";
import type { components } from "../api/schema";
import { loadSettings, type Settings } from "../api/settings";
import { RECORDS_HERE } from "../notes/recordings/uploads";

export type ChatLinks = components["schemas"]["ChatLinks"];
type ChatReport = components["schemas"]["ChatReport"];

const EVERY = 30 * 1000;
let started = false;

/** PC: report the running chats now and every 30 seconds while the app runs. */
export function startChatReports() {
  if (RECORDS_HERE || started) return;
  started = true;
  const report = async () => {
    const settings = loadSettings();
    if (!settings) return;
    try {
      const chats = await invoke<ChatReport[]>("chat_links");
      await call(settings, "/api/projects/chats", { method: "PUT", body: JSON.stringify({ chats }) });
    } catch {
      // offline, or an older server without the route: the next round tries again
    }
  };
  report();
  setInterval(report, EVERY);
}

export function getChatLinks(settings: Settings, projectId: string): Promise<ChatLinks> {
  return call(settings, `/api/projects/${projectId}/chats`);
}

/** Where a Remote Control session opens: the Claude app takes the same link. */
export function remoteUrl(remote: string): string {
  return `https://claude.ai/code/${remote}`;
}

/** The PC hasn't reported for over 2 minutes: its app is closed or it's off, so the chats may be gone. */
export function pcQuiet(reportedAt: string | null, now: number): boolean {
  return reportedAt === null || now - new Date(reportedAt).getTime() > 2 * 60 * 1000;
}
