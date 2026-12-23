// Several notes and folders selected at once (select-several/01-notes_spec.md). The contract put only
// the row keys here; the rules for archiving and moving several are added by 01.

import type { Folder, Note } from "../sync/db";
import { shownFolder, subFolderIds } from "./notes";

export type RowKind = "note" | "folder";

/** The selection key of a note row. */
export const noteKey = (id: string) => `note:${id}`;
/** The selection key of a folder row. */
export const folderKey = (id: string) => `folder:${id}`;

/** A key back into what it names; anything else → null. */
export function parseKey(key: unknown): { kind: RowKind; id: string } | null {
  if (typeof key !== "string") return null;
  const at = key.indexOf(":");
  if (at < 0) return null;
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  if ((kind !== "note" && kind !== "folder") || id === "") return null;
  return { kind, id };
}

// ---- Rules for archiving and moving several (pure; tested in several_test.ts) ----


/** The parsed keys, split by kind; anything unparsable is dropped. */
export function splitKeys(keys: readonly string[]): { noteIds: string[]; folderIds: string[] } {
  const noteIds: string[] = [];
  const folderIds: string[] = [];
  for (const key of keys) {
    const parsed = parseKey(key);
    if (parsed?.kind === "note") noteIds.push(parsed.id);
    else if (parsed?.kind === "folder") folderIds.push(parsed.id);
  }
  return { noteIds, folderIds };
}

/**
 * Drops every selected item that sits, at any depth, inside a selected folder, by the folder chain
 * on this device (a note whose folder isn't on the device is at the top level). Such an item goes
 * along with its folder, so nothing is written for it. Keeps the order of `keys`.
 */
export function outermost(keys: readonly string[], folders: Folder[], notes: Note[]): string[] {
  const { folderIds } = splitKeys(keys);
  const chosen = new Set(folderIds);
  const byId = new Map(folders.map((f) => [f.id, f]));
  const ids = new Set(byId.keys());
  const noteFolder = new Map(notes.map((n) => [n.id, n.folder_id]));
  const order = new Map(folderIds.map((id, i) => [id, i] as const));
  // The folders above `start`, nearest first; stops at the top or where a loop comes round again
  const above = function* (start: string | null, seen = new Set<string>()) {
    let id = start;
    while (id && !seen.has(id)) {
      seen.add(id);
      yield id;
      id = shownFolder(byId.get(id)?.parent_id, ids);
    }
  };
  // True when a selected folder is somewhere above, starting the walk at `start`. `self` is the
  // folder being checked. In a loop (A in B and B in A, after two offline moves) the walk comes back
  // to it: it must not count as a selected folder above itself, and of the selected folders in the
  // same loop only the first in the selection is kept, so one of them is still written.
  const underChosen = (start: string | null, self?: string): boolean => {
    for (const id of above(start, new Set(self ? [self] : []))) {
      if (!chosen.has(id)) continue;
      const sameLoop = self !== undefined && [...above(id)].includes(self);
      if (!sameLoop || order.get(id)! < order.get(self!)!) return true;
    }
    return false;
  };
  return keys.filter((key) => {
    const parsed = parseKey(key);
    if (!parsed) return false;
    if (parsed.kind === "note") return !underChosen(shownFolder(noteFolder.get(parsed.id), ids));
    const folder = byId.get(parsed.id);
    return !folder || !underChosen(shownFolder(folder.parent_id, ids), folder.id);
  });
}

/** Targets that can't be picked: the selected folders and every folder inside them. */
export function blockedTargets(folderIds: readonly string[], folders: Folder[]): Set<string> {
  const out = new Set<string>();
  for (const id of folderIds) {
    out.add(id);
    for (const inside of subFolderIds(folders, id)) out.add(inside);
  }
  return out;
}

export type MoveCheck =
  | { ok: true }
  | { ok: false; folder: Folder; target: Folder; self: boolean };

/**
 * Would moving these folders into `targetId` make a loop? The first selected folder that the target
 * is, or sits inside, is returned. Top level (null) never loops. Uses the folders as they are now.
 */
export function moveCheck(folderIds: readonly string[], targetId: string | null, folders: Folder[]): MoveCheck {
  if (targetId === null) return { ok: true };
  const byId = new Map(folders.map((f) => [f.id, f]));
  const target = byId.get(targetId);
  if (!target) return { ok: true }; // a target gone meanwhile is caught by the caller
  for (const id of folderIds) {
    const folder = byId.get(id);
    if (!folder) continue;
    if (id === targetId) return { ok: false, folder, target, self: true };
    if (subFolderIds(folders, id).has(targetId)) return { ok: false, folder, target, self: false };
  }
  return { ok: true };
}

/** The message for a refused move. */
export function loopMessage(check: Extract<MoveCheck, { ok: false }>): string {
  const a = check.folder.name;
  return check.self
    ? `Can't move “${a}” into itself.`
    : `Can't move “${a}” into “${check.target.name}”: “${check.target.name}” is inside “${a}”.`;
}

/**
 * What a move writes: the outermost items not already in the target (by the folder they show in).
 * Order follows `keys`. Items gone from the device are dropped.
 */
export function movePlan(
  keys: readonly string[],
  targetId: string | null,
  folders: Folder[],
  notes: Note[],
): { noteIds: string[]; folderIds: string[] } {
  const ids = new Set(folders.map((f) => f.id));
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const noteById = new Map(notes.map((n) => [n.id, n]));
  const { noteIds, folderIds } = splitKeys(outermost(keys, folders, notes));
  return {
    noteIds: noteIds.filter((id) => {
      const note = noteById.get(id);
      return note !== undefined && shownFolder(note.folder_id, ids) !== targetId;
    }),
    folderIds: folderIds.filter((id) => {
      const folder = folderById.get(id);
      return folder !== undefined && shownFolder(folder.parent_id, ids) !== targetId;
    }),
  };
}

export type ArchiveQuestion =
  | { kind: "none" } // one note: archived at once, as today
  | { kind: "folder"; name: string; subFolders: number; notes: number } // one folder: today's question
  | { kind: "several"; count: number };

/** Which confirmation archiving these keys needs. */
export function archiveQuestion(keys: readonly string[], folders: Folder[], notes: Note[]): ArchiveQuestion {
  if (keys.length > 1) return { kind: "several", count: keys.length };
  const parsed = keys.length === 1 ? parseKey(keys[0]) : null;
  if (parsed?.kind !== "folder") return { kind: "none" };
  const ids = new Set(folders.map((f) => f.id));
  const inside = subFolderIds(folders, parsed.id);
  const notesInside = notes.filter((n) => {
    const shown = shownFolder(n.folder_id, ids);
    return shown === parsed.id || (shown !== null && inside.has(shown));
  }).length;
  const name = folders.find((f) => f.id === parsed.id)?.name ?? "";
  return { kind: "folder", name, subFolders: inside.size, notes: notesInside };
}

/** The question's text; "" for none. */
export function archiveQuestionText(q: ArchiveQuestion): string {
  if (q.kind === "folder")
    return `Archive “${q.name}” with ${q.subFolders} sub-folders and ${q.notes} notes? Restore it from the Archive page.`;
  // One item only when the selection shrank to a note while the question was open
  if (q.kind === "several" && q.count === 1) return "Archive 1 item? Restore it from the Archive page.";
  if (q.kind === "several")
    return `Archive ${q.count} items? Folders take what's inside them along. Restore them from the Archive page.`;
  return "";
}

/** The bar's line after some writes failed. */
export function failureMessage(failed: number, verb: "archived" | "moved", error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `${failed} couldn't be ${verb} on this device: ${reason}`;
}

/**
 * Runs the writes one after another; a failed one doesn't stop the rest. Returns the keys that
 * failed (in order) and the last error, so the screen can keep just those selected and say why.
 */
export async function writeEach(
  keys: readonly string[],
  write: (key: string) => Promise<void>,
): Promise<{ failed: string[]; error: unknown }> {
  const failed: string[] = [];
  let error: unknown = null;
  for (const key of keys) {
    try {
      await write(key);
    } catch (e) {
      console.error(e);
      failed.push(key);
      error = e;
    }
  }
  return { failed, error };
}
