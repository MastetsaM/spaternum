import { describe, expect, it } from "vitest";
import { itemKey } from "../archive/several";
import { folderKey, noteKey, parseKey } from "../notes/several";
import { add, clear, click, isSelecting, prune, range, same, selectAll, setKeys, toggle, type Selection } from "./selection";

const order = ["a", "b", "c", "d", "e"];
const sel = (selected: string[], anchor: string | null = null): Selection => ({ selected, anchor });

describe("toggle", () => {
  it("adds a key, in screen order, and makes it the anchor", () => {
    expect(toggle(sel(["d"]), "b", order)).toEqual(sel(["b", "d"], "b"));
  });
  it("removes a selected key", () => {
    expect(toggle(sel(["b", "d"], "b"), "d", order)).toEqual(sel(["b"], "d"));
  });
  it("removing the last key ends selecting", () => {
    expect(isSelecting(toggle(sel(["b"], "b"), "b", order))).toBe(false);
  });
  it("ignores a key that isn't on screen", () => {
    expect(toggle(sel(["b"], "b"), "zz", order)).toEqual(sel(["b"], "b"));
  });
});

describe("range", () => {
  it("adds everything between anchor and key, forwards", () => {
    expect(range(sel(["b"], "b"), "d", order)).toEqual(sel(["b", "c", "d"], "d"));
  });
  it("adds everything between anchor and key, backwards", () => {
    expect(range(sel(["d"], "d"), "b", order)).toEqual(sel(["b", "c", "d"], "b"));
  });
  it("keeps what was already selected outside the range", () => {
    expect(range(sel(["a", "e", "c"], "c"), "d", order).selected).toEqual(["a", "c", "d", "e"]);
  });
  it("doesn't drop selected keys inside the range either", () => {
    expect(range(sel(["b", "c"], "b"), "c", order).selected).toEqual(["b", "c"]);
  });
  it("with no anchor, adds just the key", () => {
    expect(range(clear(), "c", order)).toEqual(sel(["c"], "c"));
  });
  it("with an anchor no longer on screen, acts like ctrl adding the key", () => {
    expect(range(sel(["a"], "gone"), "c", order)).toEqual(sel(["a", "c"], "c"));
  });
  it("uses the order as it is now", () => {
    const now = ["a", "x", "b", "c"];
    expect(range(sel(["a"], "a"), "b", now).selected).toEqual(["a", "x", "b"]);
  });
  it("ignores a key not on screen and drops vanished keys", () => {
    expect(range(sel(["a", "gone"], "a"), "zz", order)).toEqual(sel(["a"], "a"));
  });
});

describe("click", () => {
  it("a plain click when not selecting returns null (the row opens as before)", () => {
    expect(click(clear(), "b", {}, order)).toBeNull();
  });
  it("ctrl click starts selecting", () => {
    expect(click(clear(), "b", { ctrl: true }, order)).toEqual(sel(["b"], "b"));
  });
  it("shift click with no anchor starts selecting with that key", () => {
    expect(click(clear(), "c", { shift: true }, order)).toEqual(sel(["c"], "c"));
  });
  it("shift wins over ctrl", () => {
    expect(click(sel(["a"], "a"), "c", { ctrl: true, shift: true }, order)?.selected).toEqual(["a", "b", "c"]);
  });
  it("a plain click while selecting toggles", () => {
    expect(click(sel(["a"], "a"), "c", {}, order)).toEqual(sel(["a", "c"], "c"));
    expect(click(sel(["a", "c"], "a"), "c", {}, order)).toEqual(sel(["a"], "c"));
  });
});

describe("prune", () => {
  it("drops keys no longer on screen and keeps screen order", () => {
    expect(prune(sel(["e", "b", "gone"], "b"), order)).toEqual(sel(["b", "e"], "b"));
  });
  it("drops the anchor if it's gone", () => {
    expect(prune(sel(["a"], "gone"), order)).toEqual(sel(["a"], null));
  });
  it("empties to not selecting when everything is gone", () => {
    const after = prune(sel(["x", "y"], "x"), order);
    expect(after).toEqual(clear());
    expect(isSelecting(after)).toBe(false);
  });
  it("an empty list drops everything", () => {
    expect(prune(sel(["a"], "a"), [])).toEqual(clear());
  });
});

describe("selectAll, setKeys, add", () => {
  it("selectAll selects every key on screen", () => {
    expect(selectAll(order).selected).toEqual(order);
  });
  it("selectAll keeps an anchor that's on screen", () => {
    expect(selectAll(order, sel(["b"], "b")).anchor).toBe("b");
    expect(selectAll(order, sel([], "gone")).anchor).toBeNull();
  });
  it("selectAll of an empty list selects nothing", () => {
    expect(isSelecting(selectAll([]))).toBe(false);
  });
  it("setKeys keeps only keys on screen, in screen order", () => {
    expect(setKeys(sel(["a"], "a"), ["d", "zz", "b", "d"], order)).toEqual(sel(["b", "d"], null));
    expect(setKeys(sel(["b"], "b"), ["b"], order)).toEqual(sel(["b"], "b"));
  });
  it("add never removes", () => {
    expect(add(sel(["b"], "a"), "b", order)).toEqual(sel(["b"], "b"));
    expect(add(clear(), "c", order)).toEqual(sel(["c"], "c"));
  });
});

describe("unexpected data", () => {
  it("duplicate keys in the order take their first place", () => {
    expect(range(sel(["a"], "a"), "c", ["a", "b", "a", "c"]).selected).toEqual(["a", "b", "c"]);
  });
  it("doesn't throw on a malformed state or order", () => {
    const bad = { selected: null, anchor: undefined } as unknown as Selection;
    expect(() => toggle(bad, "a", order)).not.toThrow();
    expect(toggle(bad, "a", order)).toEqual(sel(["a"], "a"));
    expect(prune(bad, order)).toEqual(clear());
    expect(prune(sel(["a"]), null as unknown as string[])).toEqual(clear());
    expect(click(bad, "a", undefined as unknown as object, order)).toBeNull();
    expect(isSelecting(null)).toBe(false);
  });
  it("same compares keys and anchor", () => {
    expect(same(sel(["a"], "a"), sel(["a"], "a"))).toBe(true);
    expect(same(sel(["a"], "a"), sel(["a"], null))).toBe(false);
    expect(same(sel(["a"]), sel(["a", "b"]))).toBe(false);
  });
});

describe("row keys", () => {
  it("notes and folders round-trip and never mix", () => {
    expect(parseKey(noteKey("x1"))).toEqual({ kind: "note", id: "x1" });
    expect(parseKey(folderKey("x1"))).toEqual({ kind: "folder", id: "x1" });
    expect(noteKey("x1")).not.toBe(folderKey("x1"));
  });
  it("anything else parses to null", () => {
    for (const bad of ["", "note:", "x1", "card:x1", null, 3]) expect(parseKey(bad)).toBeNull();
  });
  it("archive keys keep the same id in two modules apart and ignore the type", () => {
    expect(itemKey({ module: "notes", id: "a" })).toBe("notes:a");
    expect(itemKey({ module: "notes", id: "a" })).not.toBe(itemKey({ module: "calendar", id: "a" }));
  });
});
