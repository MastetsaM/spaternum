import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { COLUMNS, errorMessage, listAllCards, listCards, moveCard } from "./board";

const settings = { server: "http://pi", token: "t" };

describe("COLUMNS", () => {
  it("holds the six columns in board order, with their labels", () => {
    expect(COLUMNS.map((c) => c.id)).toEqual(["backlog", "analysis", "ready", "in_progress", "review", "done"]);
    expect(COLUMNS.map((c) => c.label)).toEqual(["Backlog", "Analysis", "Ready", "In Progress", "Review", "Done"]);
  });
});

describe("errorMessage", () => {
  it("says the server is needed when it isn't reachable", () =>
    expect(errorMessage(new ApiError(0, "server not reachable"))).toBe("The board needs the server — it isn't reachable."));
  it("shows the server's detail", () =>
    expect(errorMessage(new ApiError(422, '{"detail":"the feature belongs to another project"}'))).toBe(
      "the feature belongs to another project",
    ));
  it("falls back to the status for other answers", () => {
    expect(errorMessage(new ApiError(500, "Internal Server Error"))).toBe("Server error 500");
    expect(errorMessage(new ApiError(422, '{"detail":[{"msg":"bad"}]}'))).toBe("Server error 422"); // Pydantic's list
  });
  it("shows anything else as text", () => expect(errorMessage(new Error("boom"))).toBe("Error: boom"));
});

describe("calls", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch() {
    const fetch = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }
  const sent = (fetch: ReturnType<typeof stubFetch>) => fetch.mock.calls[0] as unknown as [string, RequestInit];

  it("adds only the filters that are set", async () => {
    const fetch = stubFetch();
    await listCards(settings, "p1");
    await listCards(settings, "p1", "f1");
    await listAllCards(settings, { project: "p1", feature: null });
    expect(fetch.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual([
      "http://pi/api/board/projects/p1/cards",
      "http://pi/api/board/projects/p1/cards?feature=f1",
      "http://pi/api/board/cards?project=p1",
    ]);
  });

  it("sends a move as a column", async () => {
    const fetch = stubFetch();
    await moveCard(settings, "c1", "review");
    const [url, init] = sent(fetch);
    expect([url, init.method, init.body]).toEqual(["http://pi/api/board/cards/c1/move", "POST", '{"column":"review"}']);
  });
});
