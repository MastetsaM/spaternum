// The PC's project clones and chat, through the Rust commands in src-tauri/src/projects.rs
// (projects_spec.md, Chat and Archive). Not used on the phone.

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Settings } from "../api/settings";

/** The server's host name, which is also where the PC clones from over SSH (git@<host>:projects/<folder>). */
export function gitHost(settings: Settings): string {
  return new URL(settings.server).hostname;
}

/** One of the project's chats in a terminal window of its own, next to the app. */
export function openChatWindow(settings: Settings, folder: string, session: string, title: string): Promise<void> {
  return invoke("project_open_chat", { host: gitHost(settings), folder, session, title });
}

/** A file of the project in the PC's file manager, selected in its folder; "" for the project's folder. */
export function showFolder(settings: Settings, folder: string, path: string): Promise<void> {
  return invoke("project_show_folder", { host: gitHost(settings), folder, path });
}

export function cloneState(folder: string): Promise<"missing" | "clean" | "unpushed"> {
  return invoke("project_clone_state", { folder });
}

/** "removed", "missing", or "unpushed" (kept). */
export function removeClone(folder: string): Promise<string> {
  return invoke("project_remove_clone", { folder });
}

/** Deletes clones of projects no longer listed; answers the ones kept for unpushed changes. */
export function pruneClones(keep: string[]): Promise<string[]> {
  return invoke("project_prune_clones", { keep });
}

/** The folder picker, several at once; [] when cancelled. */
export async function pickFolders(): Promise<string[]> {
  const picked = await open({ directory: true, multiple: true, title: "Import folders as projects" });
  return picked ?? [];
}

/** A git bundle of the folder, for importProject: a git repo keeps its history (projects_spec.md, Import). */
export function bundleFolder(path: string): Promise<ArrayBuffer> {
  return invoke("project_bundle_folder", { path });
}
