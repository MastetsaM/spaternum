// archiveFolder's note of "archived on this device" (select-several/01-notes_spec.md): it must not
// outlive a failed write, or the folder stays while its contents are hidden.

import { beforeEach, describe, expect, it, vi } from "vitest";

const doc = { incrementalModify: vi.fn() };
vi.mock("../sync/db", () => ({
  getDb: async () => ({ note_folders: { findOne: () => ({ exec: async () => doc }) } }),
}));
vi.mock("../sync/clock", () => ({ serverNow: () => "2026-12-23T10:00:00.000Z" }));

const { archiveFolder } = await import("./store");
const KEY = "spaternum.archivedFolders";

describe("archiveFolder", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    doc.incrementalModify.mockReset();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    } as Storage;
  });

  it("keeps the folder noted as archived here after the write succeeds", async () => {
    doc.incrementalModify.mockResolvedValue(undefined);
    await archiveFolder("f");
    expect(JSON.parse(store.get(KEY)!)).toEqual({ f: "2026-12-23T10:00:00.000Z" });
  });

  it("takes the note back when the write fails, and keeps the others", async () => {
    store.set(KEY, JSON.stringify({ old: "2026-12-01T00:00:00.000Z" }));
    doc.incrementalModify.mockRejectedValue(new Error("disk full"));
    await expect(archiveFolder("f")).rejects.toThrow("disk full");
    expect(JSON.parse(store.get(KEY)!)).toEqual({ old: "2026-12-01T00:00:00.000Z" });
  });
});
