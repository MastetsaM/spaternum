import { describe, expect, it } from "vitest";
import { pcQuiet, remoteUrl } from "./remote";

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
});
