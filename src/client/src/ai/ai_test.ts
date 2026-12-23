// ai-menu/03-client_spec.md: the name check, the link step's lines and the page's error text.
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { aiErrorMessage, NAME_RULE, syncFailed, syncMessage, validName, type AiSync } from "./ai";

const sync = (over: Partial<AiSync> = {}): AiSync => ({
  state: "clean",
  pulled: true,
  linked: ["agents/a.md"],
  removed: [],
  clashes: [],
  error: null,
  ...over,
});

describe("validName", () => {
  it("takes good names", () => {
    for (const n of ["a", "my-agent", "x1", "a".repeat(64), "  padded  ", "1-2-3"]) expect(validName(n)).toBeNull();
  });

  it("refuses bad names with the server's reason", () => {
    for (const n of ["", "   ", "A", "a_b", "-a", "a-", "a".repeat(65), "a/b", "..", "../x", "a b", "é"])
      expect(validName(n)).toBe(NAME_RULE);
  });
});

describe("syncMessage", () => {
  it("says all is linked when nothing else happened", () => {
    expect(syncMessage(sync())).toEqual([{ text: "Agents and skills are linked for every Claude Code chat on this PC." }]);
  });

  it("names clashes and removed links", () => {
    expect(syncMessage(sync({ clashes: ["agents/x.md", "skills/y"] }))).toEqual([
      { text: "Left alone in ~/.claude (not made by the app): agents/x.md, skills/y." },
    ]);
    expect(syncMessage(sync({ removed: ["skills/old"] }))).toEqual([{ text: "Unlinked, gone from ai/: skills/old." }]);
  });

  it("says why an unpushed clone wasn't pulled", () => {
    const lines = syncMessage(sync({ state: "unpushed", pulled: false }));
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toMatch(/^This PC's ai\/ has changes that aren't on the server, so it wasn't pulled/);
    expect(lines[0].error).toBeUndefined();
  });

  it("shows the error as is, in the error colour", () => {
    expect(syncMessage(sync({ state: "missing", error: "git clone failed: no route" }))).toEqual([
      { text: "git clone failed: no route", error: true },
    ]);
  });

  it("still says something for a missing clone with no reason", () => {
    expect(syncMessage(sync({ state: "missing", linked: [] }))[0].error).toBe(true);
  });

  it("wraps a failed Tauri call", () => {
    expect(syncFailed("not built yet")).toEqual({ text: "Couldn't link the AI library on this PC: not built yet", error: true });
    expect(syncFailed(new Error("boom")).text).toBe("Couldn't link the AI library on this PC: boom");
  });
});

describe("aiErrorMessage", () => {
  it("shows the server's words and says when it isn't reachable", () => {
    const missing = JSON.stringify({ detail: "The AI library isn't set up on the server (files/ai/)." });
    expect(aiErrorMessage(new ApiError(404, missing))).toBe("The AI library isn't set up on the server (files/ai/).");
    expect(aiErrorMessage(new ApiError(409, JSON.stringify({ detail: "An agent named x already exists." })))).toBe(
      "An agent named x already exists.",
    );
    expect(aiErrorMessage(new ApiError(0, "server not reachable"))).toBe("The AI page needs the server — it isn't reachable.");
  });
});
