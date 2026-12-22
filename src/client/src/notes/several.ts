// Several notes and folders selected at once (select-several/01-notes_spec.md). The contract put only
// the row keys here; the rules for archiving and moving several are added by 01.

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
