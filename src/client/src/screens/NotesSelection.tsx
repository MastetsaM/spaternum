// Notes list: the actions in the selection bar, Archive and Move to (select-several/01-notes_spec.md).
// Wired into NotesScreen's list by the contract; this stub renders nothing until 01 fills it.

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
};

export function NotesSelectionActions(_props: NotesSelectionProps) {
  return null;
}
