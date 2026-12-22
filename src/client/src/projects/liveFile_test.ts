import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { afterRead, isConflict, keepDraft, keptDraft } from "./liveFile";

describe("live file", () => {
  it("shows a file read again when not editing, whatever its version", () => {
    expect(afterRead(false, "v1", "v1")).toBe("show");
    expect(afterRead(false, "v1", "v2")).toBe("show");
  });

  it("while editing, offers only a version newer than the one the edit started from", () => {
    expect(afterRead(true, "v1", "v2")).toBe("offer");
    expect(afterRead(true, "v1", "v1")).toBe("nothing"); // e.g. the event of this device's own save
  });

  it("treats a 409 as a newer version, other failures as errors", () => {
    expect(isConflict(new ApiError(409, "changed"))).toBe(true);
    expect(isConflict(new ApiError(500, "boom"))).toBe(false);
    expect(isConflict(new ApiError(0, "offline"))).toBe(false);
    expect(isConflict(new Error("x"))).toBe(false);
  });
});

describe("kept drafts", () => {
  it("keeps an edit per project and file until it ends", () => {
    keepDraft("p", "a.md", "hello", "v1");
    expect(keptDraft("p", "a.md")).toEqual({ text: "hello", version: "v1" });
    expect(keptDraft("q", "a.md")).toBeUndefined();
    keepDraft("p", "a.md", null, "v1");
    expect(keptDraft("p", "a.md")).toBeUndefined();
  });
});
