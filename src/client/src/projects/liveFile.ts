// What the reader does when its file may have changed on the server (projects_spec.md, Editing and Live updates).
// Everyone sees the same version: a file being read is shown again; one being edited keeps the text box and offers
// the newer version ("Load it" / "Keep mine"). Rules only; ProjectReader wires them to the stream and the server.

import { ApiError } from "../api/client";

/**
 * After reading the file's version from the server: "show" it (not editing), do "nothing" (editing, and it is
 * still the version the edit started from — e.g. the event of this device's own save), or "offer" the newer one.
 */
export function afterRead(editing: boolean, ours: string, theirs: string): "show" | "offer" | "nothing" {
  if (!editing) return "show";
  return theirs === ours ? "nothing" : "offer";
}

/** A save refused because the file changed since it was read: offer the newer version instead of an error. */
export function isConflict(e: unknown): boolean {
  return e instanceof ApiError && e.status === 409;
}

/**
 * Unsaved edits, by project and file, with the version each started from. A reader is remounted when its tab moves
 * to the other side or the area splits; the new one picks the edit up here instead of losing it. Kept while the app
 * runs, like the open tabs.
 */
const drafts = new Map<string, { text: string; version: string }>();
const draftKey = (project: string, path: string) => `${project}\n${path}`;

export function keepDraft(project: string, path: string, text: string | null, version: string): void {
  if (text === null) drafts.delete(draftKey(project, path));
  else drafts.set(draftKey(project, path), { text, version });
}

export function keptDraft(project: string, path: string): { text: string; version: string } | undefined {
  return drafts.get(draftKey(project, path));
}
