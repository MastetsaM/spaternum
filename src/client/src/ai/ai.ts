// The AI page's calls (ai-menu_spec.md): the PC's link step (src-tauri/src/ai.rs, ai_sync) and New agent / New skill
// (POST /api/ai/agents, /api/ai/skills). Files, chats and the tree go through the project page's own pieces with
// projectId = AI_ID and folder = AI_FOLDER (projects/files.ts, projects/chats.ts).
// The rules (ai-menu/03-client_spec.md): the name check, the link step's lines and the page's error text, pure and tested.

import { invoke } from "@tauri-apps/api/core";
import { ApiError, call } from "../api/client";
import type { components } from "../api/schema";
import type { Settings } from "../api/settings";
import { gitHost } from "../projects/pc";
import { errorMessage } from "../projects/projects";

/** What the PC's link step did. Names are `agents/<name>.md` and `skills/<name>`. */
export type AiSync = {
  state: "missing" | "clean" | "unpushed";
  pulled: boolean;
  linked: string[]; // links made or already right
  removed: string[]; // links taken away: their target is gone
  clashes: string[]; // left alone: something the app didn't make is there
  error: string | null;
};

export type LibraryItem = components["schemas"]["LibraryItem"];

/** PC: pull the ai/ clone when it's clean and link its agents and skills into ~/.claude/. Refused on the phone. */
export function aiSync(settings: Settings): Promise<AiSync> {
  return invoke<AiSync>("ai_sync", { host: gitHost(settings) });
}

/** Make agents/<name>.md from the template; the server commits it. 409 taken, 422 bad name, with the reason. */
export function createAgent(settings: Settings, name: string): Promise<LibraryItem> {
  return call(settings, "/api/ai/agents", { method: "POST", body: JSON.stringify({ name }) });
}

/** Make skills/<name>/SKILL.md from the template; the server commits it. 409 taken, 422 bad name, with the reason. */
export function createSkill(settings: Settings, name: string): Promise<LibraryItem> {
  return call(settings, "/api/ai/skills", { method: "POST", body: JSON.stringify({ name }) });
}

/** The server's name rule, with its words (ai-menu/01-server_spec.md): checked here first so a typo needs no network. */
export const NAME_RULE = "Use lowercase letters, digits and -, up to 64 characters, not starting or ending with -.";

/** null when the name (trimmed) is good, else the reason. */
export function validName(name: string): string | null {
  const n = name.trim();
  return /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(n) ? null : NAME_RULE;
}

/** One line under the tree saying what the PC's link step did; `error` lines show in the error colour. */
export type SyncLine = { text: string; error?: boolean };

/** What the link step did, as the lines the page shows. */
export function syncMessage(result: AiSync): SyncLine[] {
  const lines: SyncLine[] = [];
  if (result.error) lines.push({ text: result.error, error: true });
  if (result.state === "unpushed")
    lines.push({
      text: "This PC's ai/ has changes that aren't on the server, so it wasn't pulled and the links stay as they were. Commit and push them first.",
    });
  if (result.clashes.length) lines.push({ text: `Left alone in ~/.claude (not made by the app): ${result.clashes.join(", ")}.` });
  if (result.removed.length) lines.push({ text: `Unlinked, gone from ai/: ${result.removed.join(", ")}.` });
  if (!lines.length) {
    lines.push(
      result.state === "clean"
        ? { text: "Agents and skills are linked for every Claude Code chat on this PC." }
        : { text: "The AI library isn't on this PC yet.", error: true }, // "missing" with no reason given
    );
  }
  return lines;
}

/** The Tauri call itself failed (an older app, the phone): the page still works. */
export function syncFailed(e: unknown): SyncLine {
  const text = e instanceof Error ? e.message : String(e);
  return { text: `Couldn't link the AI library on this PC: ${text}`, error: true };
}

/** What to show when a call to /api/ai fails: the server's own words (e.g. the no-library 404), or why it couldn't be asked. */
export function aiErrorMessage(e: unknown): string {
  if (e instanceof ApiError && e.status === 0) return "The AI page needs the server — it isn't reachable.";
  return errorMessage(e);
}
