import { describe, expect, it, vi } from "vitest";
import type { Folder, Note } from "../sync/db";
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
  splitKeys,
  writeEach,
} from "./several";

const T = "2026-12-22T10:00:00.000Z";

function note(id: string, folder_id: string | null = null, fields: Partial<Note> = {}): Note {
  return { id, title: "", body: id, tags: [], pinned: false, folder_id, created_at: T, updated_at: T, edited_at: T, ...fields };
}
function folder(id: string, parent_id: string | null = null, name = id): Folder {
  return { id, parent_id, name, created_at: T, updated_at: T };
}

// Work › Clients › Acme; Home; a note in each, one note at the top, one in a folder not on the device
const folders = [folder("work", null, "Work"), folder("clients", "work", "Clients"), folder("acme", "clients", "Acme"), folder("home", null, "Home")];
const notes = [
  note("n-top"),
  note("n-work", "work"),
  note("n-acme", "acme", { pinned: true }),
  note("n-home", "home"),
  note("n-lost", "gone"),
];

describe("splitKeys", () => {
  it("splits by kind and drops what doesn't parse", () => {
    expect(splitKeys([noteKey("a"), folderKey("b"), "junk", "card:c"])).toEqual({ noteIds: ["a"], folderIds: ["b"] });
  });
});

describe("outermost", () => {
  it("drops a note and a sub-folder inside a selected folder, at any depth", () => {
    const keys = [noteKey("n-acme"), folderKey("work"), folderKey("acme"), noteKey("n-work"), noteKey("n-home")];
    expect(outermost(keys, folders, notes)).toEqual([folderKey("work"), noteKey("n-home")]);
  });
  it("keeps a note whose folder isn't on the device (it shows at the top level)", () => {
    expect(outermost([folderKey("work"), noteKey("n-lost")], folders, notes)).toEqual([folderKey("work"), noteKey("n-lost")]);
  });
  it("keeps items when only a sibling folder is selected", () => {
    expect(outermost([folderKey("home"), noteKey("n-work"), folderKey("clients")], folders, notes)).toEqual([
      folderKey("home"),
      noteKey("n-work"),
      folderKey("clients"),
    ]);
  });
  it("doesn't run forever on a folder loop", () => {
    const loop = [folder("a", "b"), folder("b", "a")];
    expect(outermost([noteKey("x")], loop, [note("x", "a")])).toEqual([noteKey("x")]);
  });
  it("drops keys that don't parse", () => {
    expect(outermost(["junk", noteKey("n-top")], folders, notes)).toEqual([noteKey("n-top")]);
  });
});

describe("blockedTargets", () => {
  it("is the selected folders and everything inside them", () => {
    expect([...blockedTargets(["clients"], folders)].sort()).toEqual(["acme", "clients"]);
    expect([...blockedTargets(["work", "home"], folders)].sort()).toEqual(["acme", "clients", "home", "work"]);
    expect(blockedTargets([], folders).size).toBe(0);
  });
});

describe("moveCheck", () => {
  it("refuses a move into itself", () => {
    const check = moveCheck(["home", "work"], "work", folders);
    expect(check).toMatchObject({ ok: false, self: true });
    if (!check.ok) expect(loopMessage(check)).toBe("Can't move “Work” into itself.");
  });
  it("refuses a move into a sub-folder two levels down", () => {
    const check = moveCheck(["work"], "acme", folders);
    expect(check).toMatchObject({ ok: false, self: false });
    if (!check.ok) expect(loopMessage(check)).toBe("Can't move “Work” into “Acme”: “Acme” is inside “Work”.");
  });
  it("allows a sibling and the top level", () => {
    expect(moveCheck(["work"], "home", folders)).toEqual({ ok: true });
    expect(moveCheck(["work", "clients"], null, folders)).toEqual({ ok: true });
  });
  it("allows any target when only notes move", () => {
    expect(moveCheck([], "acme", folders)).toEqual({ ok: true });
  });
});

describe("movePlan", () => {
  it("skips items already in the target and items inside a moving folder", () => {
    const keys = [folderKey("clients"), noteKey("n-acme"), noteKey("n-work"), noteKey("n-top"), folderKey("home")];
    // Into Work: Clients and n-work are already there; n-acme moves with Clients
    expect(movePlan(keys, "work", folders, notes)).toEqual({ noteIds: ["n-top"], folderIds: ["home"] });
  });
  it("to the top level skips what's there, including a note whose folder isn't on the device", () => {
    const keys = [noteKey("n-top"), noteKey("n-lost"), noteKey("n-home"), folderKey("home"), folderKey("clients")];
    expect(movePlan(keys, null, folders, notes)).toEqual({ noteIds: [], folderIds: ["clients"] });
  });
  it("is empty when everything is already there", () => {
    expect(movePlan([noteKey("n-home")], "home", folders, notes)).toEqual({ noteIds: [], folderIds: [] });
  });
  it("drops items gone from the device", () => {
    expect(movePlan([noteKey("nope"), folderKey("nope")], "home", folders, notes)).toEqual({ noteIds: [], folderIds: [] });
  });
});

describe("archiveQuestion", () => {
  it("asks nothing for one note", () => {
    expect(archiveQuestion([noteKey("n-top")], folders, notes)).toEqual({ kind: "none" });
    expect(archiveQuestionText({ kind: "none" })).toBe("");
  });
  it("asks today's folder question for one folder, with its counts", () => {
    const q = archiveQuestion([folderKey("work")], folders, notes);
    expect(q).toEqual({ kind: "folder", name: "Work", subFolders: 2, notes: 2 });
    expect(archiveQuestionText(q)).toBe("Archive “Work” with 2 sub-folders and 2 notes? Restore it from the Archive page.");
  });
  it("asks the several question with the number selected", () => {
    const q = archiveQuestion([folderKey("work"), noteKey("n-acme"), noteKey("n-top")], folders, notes);
    expect(q).toEqual({ kind: "several", count: 3 });
    expect(archiveQuestionText(q)).toBe(
      "Archive 3 items? Folders take what's inside them along. Restore them from the Archive page.",
    );
  });
  it("says 1 item, not 1 items, if the selection shrank to one note while the question was open", () => {
    expect(archiveQuestionText({ kind: "several", count: 1 })).toBe("Archive 1 item? Restore it from the Archive page.");
  });
});

describe("failureMessage", () => {
  it("names the count, the verb and the reason", () => {
    expect(failureMessage(2, "archived", new Error("storage full"))).toBe("2 couldn't be archived on this device: storage full");
    expect(failureMessage(1, "moved", "nope")).toBe("1 couldn't be moved on this device: nope");
  });
});

describe("writeEach", () => {
  it("writes one after another and keeps going after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const done: string[] = [];
    const result = await writeEach(["a", "b", "c", "d"], async (key) => {
      if (key === "b" || key === "d") throw new Error(`no ${key}`);
      done.push(key);
    });
    expect(done).toEqual(["a", "c"]);
    expect(result.failed).toEqual(["b", "d"]);
    expect((result.error as Error).message).toBe("no d");
  });
  it("reports nothing when every write works", async () => {
    expect(await writeEach(["a"], async () => {})).toEqual({ failed: [], error: null });
  });
});
