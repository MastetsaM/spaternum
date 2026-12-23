// Notes list: the actions in the selection bar, Archive and Move to (select-several/01-notes_spec.md).
// Wired into NotesScreen's list by the contract. The rules (what is written, which question, which
// targets) are in notes/several.ts; this file runs the local writes one by one and reports failures.
// Everything is a local RxDB write, so it works offline and syncs later.

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { folderTree } from "../notes/notes";
import {
  archiveQuestion,
  archiveQuestionText,
  blockedTargets,
  failureMessage,
  folderKey,
  loopMessage,
  moveCheck,
  movePlan,
  noteKey,
  outermost,
  parseKey,
  splitKeys,
  writeEach,
} from "../notes/several";
import { archiveFolder, archiveNote, updateFolder, updateNote } from "../notes/store";
import type { Folder, Note } from "../sync/db";

export type NotesSelectionProps = {
  /** Selected keys in screen order (`note:<id>`, `folder:<id>`; see notes/several.ts). */
  selected: string[];
  /** From useNotesAndFolders(): archived folders' contents already hidden. */
  notes: Note[];
  folders: Folder[];
  /** Select exactly these keys (e.g. keep the ones that failed). An empty list ends selecting. */
  set: (keys: string[]) => void;
  /** End selecting. */
  end: () => void;
  /**
   * Show a line on the page (not in the bar); it stays after selecting ends. "" clears it. Used for
   * failures that arrive after the bar is gone (Back, Esc or ✕ while the writes ran).
   */
  notice: (text: string) => void;
};

type Busy = "archive" | "move" | null;
const NO_TARGET = "\u0000none"; // the "Move to…" option; never a folder id

export function NotesSelectionActions({ selected, notes, folders, set, end, notice }: NotesSelectionProps) {
  const [busy, setBusy] = useState<Busy>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  // The bar unmounts when selecting ends (Back, ✕, Esc) while writes may still run: then they
  // finish without touching the selection or history, and failures go to the page's notice.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Esc while the archive question is open closes only the question (useSelection skips an Esc whose
  // default is prevented). On document, so it runs before useSelection's listener on window.
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setConfirming(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirming]);

  const finish = (failed: string[], error: unknown, verb: "archived" | "moved") => {
    if (!mounted.current) {
      if (failed.length) notice(failureMessage(failed.length, verb, error));
      return;
    }
    setBusy(null);
    if (failed.length === 0) {
      end();
      return;
    }
    set(failed); // the ones done leave (archived) or are dropped from the selection (moved)
    setMessage(failureMessage(failed.length, verb, error));
  };

  // ---- Archive ----

  const question = archiveQuestion(selected, folders, notes);

  const archive = async () => {
    setConfirming(false);
    setMessage("");
    notice("");
    // Items inside a selected folder go along with it: only the outermost are written
    const plan = outermost(selected, folders, notes);
    if (plan.length === 0) {
      setMessage("Nothing to archive."); // never end selecting with nothing written and nothing said
      return;
    }
    setBusy("archive");
    const { failed, error } = await writeEach(plan, (key) => {
      const parsed = parseKey(key);
      if (parsed?.kind === "folder") return archiveFolder(parsed.id);
      if (parsed?.kind === "note") return archiveNote(parsed.id);
      return Promise.resolve();
    });
    finish(failed, error, "archived");
  };

  const askArchive = () => {
    setMessage("");
    if (question.kind === "none") void archive();
    else setConfirming(true);
  };

  // ---- Move to ----

  const { folderIds: selectedFolderIds } = splitKeys(selected);
  const blocked = blockedTargets(selectedFolderIds, folders);

  const move = async (e: ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    if (value === NO_TARGET) return;
    setConfirming(false);
    const targetId = value || null;
    // Checked against the folders as they are now: sync may have changed the tree since it was drawn
    if (targetId !== null && !folders.some((f) => f.id === targetId)) {
      setMessage("That folder is no longer on this device.");
      return;
    }
    const check = moveCheck(selectedFolderIds, targetId, folders);
    if (!check.ok) {
      setMessage(loopMessage(check));
      return;
    }
    setMessage("");
    notice("");
    const plan = movePlan(selected, targetId, folders, notes);
    const keys = [...plan.folderIds.map(folderKey), ...plan.noteIds.map(noteKey)];
    if (keys.length === 0) {
      // Never end selecting with nothing written and nothing said; the selection stays
      setMessage(targetId === null ? "Already at the top level — nothing moved." : "Already in that folder — nothing moved.");
      return;
    }
    setBusy("move");
    const { failed, error } = await writeEach(keys, (key) => {
      const parsed = parseKey(key);
      if (parsed?.kind === "folder") return updateFolder(parsed.id, { parent_id: targetId });
      if (parsed?.kind === "note") return updateNote(parsed.id, { folder_id: targetId });
      return Promise.resolve();
    });
    finish(failed, error, "moved");
  };

  return (
    <>
      <button type="button" disabled={busy !== null || confirming} onClick={askArchive}>
        {busy === "archive" ? "Archiving…" : "Archive"}
      </button>
      <select
        className="notes-several-move"
        aria-label="Move to"
        value={NO_TARGET}
        disabled={busy !== null}
        onChange={move}
      >
        <option value={NO_TARGET}>{busy === "move" ? "Moving…" : "Move to…"}</option>
        <option value="">Top level</option>
        {folderTree(folders).map(({ folder, depth }) => (
          <option key={folder.id} value={folder.id} disabled={blocked.has(folder.id)}>
            {"\u00a0\u00a0".repeat(depth) + folder.name}
          </option>
        ))}
      </select>

      {confirming && (
        <div className="notes-several-confirm">
          <p>{archiveQuestionText(question) || archiveQuestionText({ kind: "several", count: selected.length })}</p>
          <div className="buttons">
            <button type="button" className="danger" onClick={archive}>
              Archive
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {message && (
        <p className="notes-several-message error" role="alert">
          {message}
        </p>
      )}
    </>
  );
}
