// The project's chats inside the PC app (projects_spec.md, Chat), through src-tauri/src/chats.rs.
// Each chat is a tmux session running Claude Code: `spaternum-<folder>` first, then
// `spaternum-<folder>_2` and on. A tab attaches to one; leaving only detaches.

import { Channel, invoke } from "@tauri-apps/api/core";
import type { Settings } from "../api/settings";
import { gitHost } from "./pc";

/**
 * The AI library's key on the PC (ai-menu_spec.md): its chats are `spaternum-_ai`, `spaternum-_ai_2`, …, named "AI",
 * "AI 2" in Remote Control. A project folder is [a-z0-9-]+, never "_", so it can't clash.
 */
export const AI_FOLDER = "_ai";
export const AI_NAME = "AI";

export type ChatEvent = { kind: "data"; bytes: number[] } | { kind: "exit" };

export function firstChat(folder: string): string {
  return `spaternum-${folder}`;
}

/** The chat's number: 1 for the first, n for `_n`. */
export function chatNumber(folder: string, session: string): number {
  const first = firstChat(folder);
  if (session === first) return 1;
  return Number(session.slice(first.length + 1));
}

export function chatLabel(folder: string, session: string): string {
  return `Chat ${chatNumber(folder, session)}`;
}

/** The session New chat starts: the lowest number no running chat has. */
export function nextChat(folder: string, running: string[]): string {
  const taken = new Set(running.map((s) => chatNumber(folder, s)));
  let n = 1;
  while (taken.has(n)) n++;
  return n === 1 ? firstChat(folder) : `${firstChat(folder)}_${n}`;
}

/**
 * The chat's name in Claude's Remote Control list: the project's name with each word capitalized,
 * plus the chat's number from the second on ("Kinodylo Whop", "Kinodylo Whop 2").
 */
export function remoteTitle(projectName: string, folder: string, session: string): string {
  const name = projectName
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toLocaleUpperCase() + w.slice(1))
    .join(" ");
  const n = chatNumber(folder, session);
  return n > 1 ? `${name} ${n}` : name;
}

export function listChats(folder: string): Promise<string[]> {
  return invoke("chat_list", { folder });
}

export function attachChat(
  settings: Settings,
  folder: string,
  session: string,
  title: string,
  size: { cols: number; rows: number },
  onEvent: (event: ChatEvent) => void,
): Promise<number> {
  const events = new Channel<ChatEvent>();
  events.onmessage = onEvent;
  return invoke("chat_attach", { host: gitHost(settings), folder, session, title, ...size, events });
}

export const writeChat = (id: number, data: string) => invoke("chat_write", { id, data });
export const resizeChat = (id: number, cols: number, rows: number) => invoke("chat_resize", { id, cols, rows });
export const detachChat = (id: number) => invoke("chat_detach", { id });
export const endChat = (folder: string, session: string) => invoke("chat_end", { folder, session });
