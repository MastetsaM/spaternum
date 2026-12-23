// The AI page's calls (ai-menu_spec.md): the PC's link step (src-tauri/src/ai.rs, ai_sync) and New agent / New skill
// (POST /api/ai/agents, /api/ai/skills). Files, chats and the tree go through the project page's own pieces with
// projectId = AI_ID and folder = AI_FOLDER (projects/files.ts, projects/chats.ts).
// Contract stage (ai-menu/00-contract_spec.md): names and calls only; ai-menu/03-client_spec.md adds the rules.

import { invoke } from "@tauri-apps/api/core";
import { call } from "../api/client";
import type { components } from "../api/schema";
import type { Settings } from "../api/settings";
import { gitHost } from "../projects/pc";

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
