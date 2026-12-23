// Attack tests for select-several (security/bug pass, 2026-12-23). Each failing test names a bug
// found in the integrated feature; it passes once the bug is fixed. See select-several_spec.md.

import { describe, expect, it } from "vitest";
import { folderKey, movePlan, outermost } from "./notes/several";
import { folderTree } from "./notes/notes";
import type { Folder, Note } from "./sync/db";

const T = "2026-12-23T10:00:00.000Z";
const folder = (id: string, parent_id: string | null = null): Folder => ({ id, parent_id, name: id, created_at: T, updated_at: T });
const NO_NOTES: Note[] = [];

// Two devices moved folders into each other offline: A inside B and B inside A on this device until
// the server refuses one move (notes_spec, Edge cases). folderTree shows A at the top level and B
// inside A, so A is a row at the top level and B a row in A's list: either can be selected alone.
const loop = [folder("a", "b"), folder("b", "a")];

describe("select-several: a folder in a loop (two offline moves)", () => {
  it("is shown as a row (A at the top level, B inside A), so it can be selected", () => {
    expect(folderTree(loop).map((n) => [n.folder.id, n.depth])).toEqual([
      ["a", 0],
      ["b", 1],
    ]);
  });

  it("outermost keeps a single selected folder that sits in a loop (it is not inside another selected folder)", () => {
    // Bug: the walk up from A's parent comes back round to A itself and counts A as "a selected
    // folder above A", so A is dropped and Archive / Move write nothing, then selecting ends silently.
    expect(outermost([folderKey("a")], loop, NO_NOTES)).toEqual([folderKey("a")]);
  });

  it("outermost keeps B selected alone in A's list (same bug, from the other side of the loop)", () => {
    expect(outermost([folderKey("b")], loop, NO_NOTES)).toEqual([folderKey("b")]);
  });

  it("movePlan to Top level writes a looped folder (the way out of the loop is a silent no-op)", () => {
    // Moving A to Top level is how the user would break the loop; the bar instead ends selecting
    // as if "everything is already there".
    expect(movePlan([folderKey("a")], null, loop, NO_NOTES).folderIds).toEqual(["a"]);
  });

  it("outermost keeps one of two looped folders selected together (the first selected), so something is written", () => {
    expect(outermost([folderKey("a"), folderKey("b")], loop, NO_NOTES)).toEqual([folderKey("a")]);
    expect(outermost([folderKey("b"), folderKey("a")], loop, NO_NOTES)).toEqual([folderKey("b")]);
  });

  it("outermost still drops a folder or note inside a looped folder that is selected", () => {
    const withChild = [...loop, folder("c", "b")];
    const note = { id: "n", folder_id: "b" } as Note;
    expect(outermost([folderKey("a"), folderKey("b"), folderKey("c"), "note:n"], withChild, [note])).toEqual([folderKey("a")]);
  });
});
