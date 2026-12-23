// ai-menu/00-contract_spec.md: the AI library's files and chats go to /api/ai, a project's to /api/projects/<id>.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgent, createSkill } from "./ai";
import { AI_FOLDER, AI_NAME, chatLabel, nextChat, remoteTitle } from "../projects/chats";
import { AI_ID, readFile, readVersion, repoApi, saveFile } from "../projects/files";
import { askNewChat, getChatLinks } from "../projects/remote";

const settings = { server: "https://pi", token: "t" };
const PROJECT = "0b6c9f3e-1f7a-4a3b-9a59-3c1d2e4f5a6b";

function stubFetch(body = "{}", headers: Record<string, string> = {}) {
  const fetch = vi.fn(async () => new Response(body, { status: 200, headers }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const asked = (fetch: ReturnType<typeof stubFetch>, n = 0) => (fetch.mock.calls[n] as unknown as [string, RequestInit]);

afterEach(() => vi.unstubAllGlobals());

describe("the AI library's names", () => {
  it("routes the library to /api/ai and a project to its own path", () => {
    expect(repoApi(AI_ID)).toBe("/api/ai");
    expect(repoApi(PROJECT)).toBe(`/api/projects/${PROJECT}`);
  });

  it("reads and saves files through the right routes", async () => {
    let fetch = stubFetch("x", { "X-Version": "v1" });
    await readFile(settings, AI_ID, "agents/a b.md");
    expect(asked(fetch)[0]).toBe("https://pi/api/ai/file?path=agents%2Fa%20b.md");
    await readFile(settings, PROJECT, "CLAUDE.md");
    expect(asked(fetch, 1)[0]).toBe(`https://pi/api/projects/${PROJECT}/file?path=CLAUDE.md`);
    expect(await readVersion(settings, AI_ID, "shared.md")).toBe("v1");

    fetch = stubFetch('{"version": "v2"}');
    expect(await saveFile(settings, AI_ID, "shared.md", "text", "v1")).toBe("v2");
    expect(asked(fetch)[0]).toBe("https://pi/api/ai/file?path=shared.md&base=v1");
    expect(asked(fetch)[1].method).toBe("PUT");
  });

  it("asks the main chats and a new one through /api/ai", async () => {
    const fetch = stubFetch('{"reported_at": null, "chats": []}');
    await getChatLinks(settings, AI_ID);
    await askNewChat(settings, AI_ID);
    await getChatLinks(settings, PROJECT);
    expect(asked(fetch, 0)[0]).toBe("https://pi/api/ai/chats");
    expect(asked(fetch, 1)[0]).toBe("https://pi/api/ai/chats/new");
    expect(asked(fetch, 1)[1].method).toBe("POST");
    expect(asked(fetch, 2)[0]).toBe(`https://pi/api/projects/${PROJECT}/chats`);
  });

  it("creates agents and skills with the name in the body", async () => {
    const fetch = stubFetch('{"path": "agents/x.md", "version": "v"}');
    expect(await createAgent(settings, "x")).toEqual({ path: "agents/x.md", version: "v" });
    await createSkill(settings, "y");
    expect(asked(fetch, 0)[0]).toBe("https://pi/api/ai/agents");
    expect(asked(fetch, 1)[0]).toBe("https://pi/api/ai/skills");
    expect(JSON.parse(asked(fetch, 1)[1].body as string)).toEqual({ name: "y" });
  });

  it("names main chats spaternum-_ai, spaternum-_ai_2 and AI, AI 2", () => {
    expect(nextChat(AI_FOLDER, [])).toBe("spaternum-_ai");
    expect(nextChat(AI_FOLDER, ["spaternum-_ai"])).toBe("spaternum-_ai_2");
    expect(remoteTitle(AI_NAME, AI_FOLDER, "spaternum-_ai")).toBe("AI");
    expect(remoteTitle(AI_NAME, AI_FOLDER, "spaternum-_ai_2")).toBe("AI 2");
    expect(chatLabel(AI_FOLDER, "spaternum-_ai_3")).toBe("Chat 3");
  });
});
