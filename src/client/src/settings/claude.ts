// Claude access to the boards (settings_spec.md, Claude access): the server keeps Claude's token and the switch;
// the PC hands the token to every chat it starts (Rust `claude_env` → tmux `-e`), so nothing is set by hand.

import { invoke } from "@tauri-apps/api/core";
import { ApiError, call } from "../api/client";
import { loadSettings, type Settings } from "../api/settings";
import { RECORDS_HERE } from "../notes/recordings/uploads";

export type Access = { on: boolean; token: string; from_env: boolean };

export const ON_PC = !RECORDS_HERE;
const EVERY = 5 * 60 * 1000; // a new token made on the phone reaches the PC's next chats within this

export function getAccess(settings: Settings): Promise<Access> {
  return call(settings, "/api/claude");
}

export function setAccess(settings: Settings, on: boolean): Promise<Access> {
  return call(settings, "/api/claude", { method: "PUT", body: JSON.stringify({ on }) });
}

export function newToken(settings: Settings): Promise<Access> {
  return call(settings, "/api/claude/new-token", { method: "POST" });
}

/** What the PC's chats get: the server address and the token, or nothing (empty token) with access off. */
export function chatEnv(settings: Settings, access: Access | null): { server: string; token: string } {
  return { server: settings.server, token: access?.on ? access.token : "" };
}

/** Tells the Rust side what new chats get. PC only; a failure only means new chats can't reach the board. */
export async function handToChats(settings: Settings, access: Access | null) {
  if (!ON_PC) return;
  try {
    await invoke("claude_env", chatEnv(settings, access));
  } catch {
    // an older app without the command: chats start as before
  }
}

/** The text for a failed call on the Settings page. */
export function accessError(e: unknown): string {
  if (e instanceof ApiError && e.status === 0) return "Claude access needs the server — it isn't reachable.";
  if (e instanceof ApiError && e.status === 409) return "The Claude token is set on the server (CLAUDE_TOKEN in ops/.env).";
  if (e instanceof ApiError) return `The server answered ${e.status}.`;
  return String(e);
}

let started = false;

/** PC: fetch the access at start and every few minutes, and hand it to new chats. */
export function startClaudeEnv() {
  if (!ON_PC || started) return;
  started = true;
  const refresh = async () => {
    const settings = loadSettings();
    if (!settings) return;
    try {
      await handToChats(settings, await getAccess(settings));
    } catch {
      // offline: keep what new chats got last time
    }
  };
  void refresh();
  setInterval(refresh, EVERY);
}
