import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { itemKey, restoreSeveral, summary, toKeep, toRemove, type Run } from "./several";

type Item = { module: string; id: string; type?: string };
const items = (...ids: string[]): Item[] => ids.map((id) => ({ module: "notes", id }));

/** A fake restore: answers per id ("ok" → true, "404" → false, a number → ApiError, "boom" → Error). */
function fake(answers: Record<string, string | number> = {}) {
  const calls: string[] = [];
  const restoreOne = async (item: Item) => {
    calls.push(itemKey(item));
    const a = answers[item.id] ?? "ok";
    if (a === "ok") return true;
    if (a === "404") return false;
    if (a === "boom") throw new Error("boom");
    throw new ApiError(a as number, "x");
  };
  return { calls, restoreOne };
}

const kinds = (run: Run) => Object.fromEntries([...run.results].map(([k, o]) => [k, o.kind]));

describe("restoreSeveral", () => {
  it("restores everything, one at a time in list order, with a running count", async () => {
    const { calls, restoreOne } = fake();
    const progress: string[] = [];
    const run = await restoreSeveral(items("a", "b", "c"), restoreOne, (n, t) => progress.push(`${n}/${t}`));
    expect(calls).toEqual(["notes:a", "notes:b", "notes:c"]);
    expect(progress).toEqual(["1/3", "2/3", "3/3"]);
    expect(run.ended).toBe("done");
    expect(toRemove(run)).toEqual(["notes:a", "notes:b", "notes:c"]);
    expect(toKeep(run)).toEqual([]);
  });

  it("never runs two calls at once", async () => {
    let running = 0;
    let most = 0;
    const restoreOne = async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return true;
    };
    await restoreSeveral(items("a", "b", "c", "d", "e"), restoreOne);
    expect(most).toBe(1);
  });

  it("a 404 counts as done (already restored) and the row leaves", async () => {
    const run = await restoreSeveral(items("a", "b"), fake({ b: "404" }).restoreOne);
    expect(kinds(run)).toEqual({ "notes:a": "restored", "notes:b": "already" });
    expect(toRemove(run)).toEqual(["notes:a", "notes:b"]);
  });

  it("a 500 on one item: the rest are restored, the failed one is kept with its reason", async () => {
    const { calls, restoreOne } = fake({ b: 500 });
    const run = await restoreSeveral(items("a", "b", "c"), restoreOne);
    expect(calls).toHaveLength(3);
    expect(run.results.get("notes:b")).toEqual({ kind: "failed", reason: "Server error 500" });
    expect(toRemove(run)).toEqual(["notes:a", "notes:c"]);
    expect(toKeep(run)).toEqual(["notes:b"]);
  });

  it("an error that isn't from the server is reported, and the run goes on", async () => {
    const run = await restoreSeveral(items("a", "b"), fake({ a: "boom" }).restoreOne);
    expect(run.results.get("notes:a")).toEqual({ kind: "failed", reason: "Error: boom" });
    expect(run.results.get("notes:b")).toEqual({ kind: "restored" });
  });

  it("a 2xx whose body isn't JSON counts as restored, not failed", async () => {
    const restoreOne = async (item: Item) => {
      if (item.id === "a") throw new SyntaxError("Unexpected end of JSON input"); // what call() throws then
      return true;
    };
    const run = await restoreSeveral(items("a", "b"), restoreOne);
    expect(kinds(run)).toEqual({ "notes:a": "restored", "notes:b": "restored" });
    expect(toRemove(run)).toEqual(["notes:a", "notes:b"]);
  });

  it("status 0 mid-way marks this and the rest offline and stops", async () => {
    const { calls, restoreOne } = fake({ b: 0 });
    const run = await restoreSeveral(items("a", "b", "c", "d"), restoreOne);
    expect(calls).toEqual(["notes:a", "notes:b"]);
    expect(run.ended).toBe("offline");
    expect(kinds(run)).toEqual({ "notes:a": "restored", "notes:b": "offline", "notes:c": "offline", "notes:d": "offline" });
    expect(toKeep(run)).toEqual(["notes:b", "notes:c", "notes:d"]);
    expect(toRemove(run)).toEqual(["notes:a"]);
  });

  it("offline at the start: nothing restored, everything kept", async () => {
    const run = await restoreSeveral(items("a", "b"), fake({ a: 0 }).restoreOne);
    expect(toRemove(run)).toEqual([]);
    expect(toKeep(run)).toEqual(["notes:a", "notes:b"]);
  });

  it("401 stops the run; the rest stay selected, untried", async () => {
    const { calls, restoreOne } = fake({ b: 401 });
    const run = await restoreSeveral(items("a", "b", "c"), restoreOne);
    expect(calls).toEqual(["notes:a", "notes:b"]);
    expect(run.ended).toBe("token");
    expect(run.untried).toEqual(["notes:c"]);
    expect(toKeep(run)).toEqual(["notes:b", "notes:c"]);
  });

  it("stopped() stops after the current item; untried ones get no result and aren't kept", async () => {
    let stop = false;
    const { calls, restoreOne } = fake();
    const run = await restoreSeveral(items("a", "b", "c"), async (item) => {
      const r = await restoreOne(item);
      stop = true; // ✕ pressed while the first call was out
      return r;
    }, undefined, () => stop);
    expect(calls).toEqual(["notes:a"]);
    expect(run.ended).toBe("stopped");
    expect(run.untried).toEqual(["notes:b", "notes:c"]);
    expect(toKeep(run)).toEqual([]);
    expect(toRemove(run)).toEqual(["notes:a"]);
  });

  it("keeps the same id in two modules apart, and never looks at the type", async () => {
    const list: Item[] = [
      { module: "notes", id: "1", type: "note" },
      { module: "calendar", id: "1", type: "event" },
      { module: "agile", id: "1", type: "card" },
    ];
    const { calls, restoreOne } = fake();
    const run = await restoreSeveral(list, restoreOne);
    expect(calls).toEqual(["notes:1", "calendar:1", "agile:1"]);
    expect(run.results.size).toBe(3);
  });

  it("the same item twice is restored once", async () => {
    const { calls, restoreOne } = fake();
    await restoreSeveral(items("a", "a"), restoreOne);
    expect(calls).toEqual(["notes:a"]);
  });

  it("an empty list does nothing", async () => {
    const run = await restoreSeveral([], fake().restoreOne);
    expect(run).toEqual({ results: new Map(), untried: [], ended: "done" });
  });
});

describe("summary", () => {
  const run = async (answers: Record<string, string | number>, ...ids: string[]) =>
    summary(await restoreSeveral(items(...ids), fake(answers).restoreOne));

  it("all restored", async () => {
    expect(await run({}, "a", "b", "c", "d", "e")).toEqual({ text: "Restored 5.", error: false });
  });
  it("some already restored", async () => {
    expect(await run({ f: "404", g: "404" }, "a", "b", "c", "d", "e", "f", "g")).toEqual({
      text: "Restored 5. 2 were already restored.",
      error: false,
    });
    expect((await run({ b: "404" }, "a", "b")).text).toBe("Restored 1. 1 was already restored.");
  });
  it("some failed, grouped by reason", async () => {
    expect(await run({ f: 500, g: 500 }, "a", "b", "c", "d", "e", "f", "g")).toEqual({
      text: "Restored 5. 2 couldn't be restored (Server error 500) — still selected.",
      error: true,
    });
    expect((await run({ a: 500, b: 409, c: 500 }, "a", "b", "c")).text).toBe(
      "Restored 0. 2 couldn't be restored (Server error 500), 1 (Server error 409) — still selected.",
    );
  });
  it("offline", async () => {
    expect(await run({ d: 0 }, "a", "b", "c", "d", "e", "f", "g")).toEqual({
      text: "Restored 3. 4 need the server — still selected.",
      error: true,
    });
    expect((await run({ a: 0 }, "a")).text).toBe("Restored 0. 1 needs the server — still selected.");
  });
  it("failed and offline together say \"still selected\" once", async () => {
    expect((await run({ a: 500, c: 0 }, "a", "b", "c", "d")).text).toBe(
      "Restored 1. 1 couldn't be restored (Server error 500), 2 need the server — still selected.",
    );
  });
  it("token rejected", async () => {
    expect(await run({ b: 401 }, "a", "b", "c")).toEqual({
      text: "Restored 1. The server rejected the token — 2 not restored, still selected. Check Settings.",
      error: true,
    });
  });
  it("stopped", async () => {
    let calls = 0;
    const r = await restoreSeveral(items("a", "b", "c"), async () => (calls++, true), undefined, () => calls >= 1);
    expect(summary(r)).toEqual({ text: "Restored 1. Stopped — 2 not tried.", error: false });
    let n = 0;
    const r2 = await restoreSeveral(items("a", "b", "c"), async () => {
      if (n++ === 0) throw new ApiError(500, "x");
      return true;
    }, undefined, () => n >= 2);
    expect(summary(r2)).toEqual({ text: "Restored 1. 1 couldn't be restored (Server error 500). Stopped — 1 not tried.", error: true });
  });
});
