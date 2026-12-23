import { afterEach, describe, expect, it, vi } from "vitest";

// startChatReports talks to Tauri and the server: both faked here (the pure functions don't use them)
const invoke = vi.fn();
const call = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("../api/client", () => ({ call: (...a: unknown[]) => call(...a) }));
vi.mock("../api/settings", () => ({ loadSettings: () => ({ server: "https://pi", token: "t" }) }));

const { latestOnly, pcQuiet, remoteUrl, splitReport, startChatReports, startedChat } = await import("./remote");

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

describe("main chats in the PC's report", () => {
  const site = { folder: "site", session: "spaternum-site", remote: "session_01A" };
  const ai = { folder: "_ai", session: "spaternum-_ai", remote: "session_01B" };
  const ai2 = { folder: "_ai", session: "spaternum-_ai_2", remote: "session_01C" };

  it("puts main chats in main only and project chats in chats only", () => {
    expect(splitReport([site, ai, ai2])).toEqual({
      chats: [site],
      main: [
        { session: "spaternum-_ai", remote: "session_01B" },
        { session: "spaternum-_ai_2", remote: "session_01C" },
      ],
    });
    expect(splitReport([])).toEqual({ chats: [], main: [] });
    // a project folder that merely looks like the library is still a project
    const project = { folder: "ai", session: "spaternum-ai", remote: "session_01D" };
    expect(splitReport([project])).toEqual({ chats: [project], main: [] });
  });

  it("leaves out only the chats the server would refuse, so the rest still reach the phone", () => {
    const odd = [
      { folder: "_ai", session: "spaternum-_ai_12345", remote: "session_01E" }, // over the server's 4 digits
      { folder: "_ai", session: "spaternum-_ai_x", remote: "session_01F" },
      { folder: "Foo", session: "spaternum-Foo", remote: "session_01G" },
      { folder: "", session: "spaternum-", remote: "session_01H" },
      { folder: "site", session: "spaternum-site", remote: "session_01-bad" },
    ];
    expect(splitReport([site, ...odd, ai])).toEqual({ chats: [site], main: [{ session: "spaternum-_ai", remote: "session_01B" }] });
  });

  afterEach(() => {
    vi.useRealTimers();
    invoke.mockReset();
    call.mockReset();
  });

  it("sends both lists and starts a main chat and the projects' even when one start fails", async () => {
    vi.useFakeTimers();
    const started: unknown[] = [];
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === "chat_links") return [site, ai];
      if (cmd === "chat_list") return args.folder === "_ai" ? ["spaternum-_ai"] : [];
      if (cmd === "chat_start") {
        started.push(args);
        if (args.folder === "broken") throw new Error("no clone");
        return null;
      }
    });
    call.mockResolvedValueOnce({
      status: "ok",
      start: [
        { folder: "broken", name: "Broken" },
        { folder: "site", name: "site" },
      ],
      start_main: true,
    });
    call.mockResolvedValue({ status: "ok", start: [], start_main: false });

    startChatReports();
    await vi.advanceTimersByTimeAsync(0);

    expect(JSON.parse(call.mock.calls[0][2].body)).toEqual({ chats: [site], main: [{ session: ai.session, remote: ai.remote }] });
    expect(started).toEqual([
      expect.objectContaining({ folder: "broken", session: "spaternum-broken" }),
      expect.objectContaining({ folder: "site", session: "spaternum-site", title: "Site" }),
      expect.objectContaining({ folder: "_ai", session: "spaternum-_ai_2", title: "AI 2" }),
    ]);
    // reports again 5 s later, not in 10
    await vi.advanceTimersByTimeAsync(5000);
    expect(call).toHaveBeenCalledTimes(2);
  });
});
