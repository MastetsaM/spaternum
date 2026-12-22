import { describe, expect, it } from "vitest";
import { latestOnly, pcQuiet, remoteUrl, startedChat } from "./remote";

describe("phone chat links", () => {
  it("opens the Remote Control session", () => {
    expect(remoteUrl("session_01ABC")).toBe("https://claude.ai/code/session_01ABC");
  });

  it("says when the PC has gone quiet", () => {
    const now = Date.parse("2026-12-21T12:00:00Z");
    expect(pcQuiet(null, now)).toBe(true);
    expect(pcQuiet("2026-12-21T11:59:30Z", now)).toBe(false);
    expect(pcQuiet("2026-12-21T11:58:30Z", now)).toBe(true);
  });

  it("finds the new chat by its Remote Control session, even under a reused name", () => {
    const before = new Set(["session_01A", "session_01B"]);
    const a = { session: "spaternum-site", remote: "session_01A" };
    expect(startedChat(before, [a])).toBeUndefined();
    // chat 2 ended on the PC and the new one took its name
    const again = { session: "spaternum-site_2", remote: "session_01C" };
    expect(startedChat(before, [a, again])).toEqual(again);
  });

  it("keeps only the last read asked", () => {
    const reads = latestOnly();
    const first = reads.start();
    const second = reads.start();
    expect(reads.isLatest(first)).toBe(false);
    expect(reads.isLatest(second)).toBe(true);
  });
});
