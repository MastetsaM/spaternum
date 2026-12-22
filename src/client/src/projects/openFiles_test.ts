import { describe, expect, it } from "vitest";
import {
  allFiles,
  canMove,
  canSplit,
  closeTab,
  focusedFile,
  focusSide,
  isSplit,
  keepTabs,
  loadTabs,
  moveTab,
  NO_TABS,
  openTab,
  tabLabel,
  toggleSplit,
  type Tabs,
} from "./openFiles";

const opened = (...paths: string[]) => paths.reduce(openTab, NO_TABS);
// a, b on the left (a shown), c, d on the right (d shown), right focused
const split: Tabs = { left: ["a", "b"], right: ["c", "d"], shown: { left: "a", right: "d" }, focus: "right" };

describe("open file tabs, one side", () => {
  it("adds each file once, in order, and shows it", () => {
    const t = openTab(opened("a.md", "src/b.py"), "a.md");
    expect(t.left).toEqual(["a.md", "src/b.py"]);
    expect(focusedFile(t)).toBe("a.md");
    expect(isSplit(t)).toBe(false);
  });

  it("null shows the project's files and keeps the tabs", () => {
    const t = openTab(opened("a", "b"), null);
    expect(t.left).toEqual(["a", "b"]);
    expect(focusedFile(t)).toBeNull();
  });

  it("shows the neighbour when the shown tab closes", () => {
    let t = openTab(opened("x", "y", "z"), "y");
    t = closeTab(t, "y");
    expect([t.left, focusedFile(t)]).toEqual([["x", "z"], "z"]);
    t = closeTab(t, "z");
    expect([t.left, focusedFile(t)]).toEqual([["x"], "x"]);
    t = closeTab(openTab(t, null), "x"); // another one was shown
    expect([t.left, focusedFile(t)]).toEqual([[], null]);
    expect(focusedFile(closeTab(opened("only"), "only"))).toBeNull();
    expect(closeTab(t, "not-open")).toBe(t);
  });

  it("is kept per project", () => {
    keepTabs("p1", opened("a"));
    expect(loadTabs("p1").left).toEqual(["a"]);
    expect(loadTabs("p2")).toEqual(NO_TABS);
  });
});

describe("side by side", () => {
  it("is offered with a file shown and two or more open", () => {
    expect(canSplit(opened("a"))).toBe(false);
    expect(canSplit(openTab(opened("a", "b"), null))).toBe(false);
    expect(canSplit(opened("a", "b"))).toBe(true);
    expect(toggleSplit(opened("a"))).toEqual(opened("a"));
  });

  it("moves the shown file to a new right side, which gets the focus", () => {
    const t = toggleSplit(openTab(opened("a", "b", "c"), "b"));
    expect(t).toEqual({ left: ["a", "c"], right: ["b"], shown: { left: "c", right: "b" }, focus: "right" });
    expect(focusedFile(t)).toBe("b"); // the address doesn't change
  });

  it("pressed again goes back to one row, keeping the focused side's file", () => {
    expect(toggleSplit(split)).toEqual({ left: ["a", "b", "c", "d"], right: [], shown: { left: "d", right: null }, focus: "left" });
    expect(focusedFile(toggleSplit(focusSide(split, "left")))).toBe("a");
  });

  it("opens a new file on the side last clicked", () => {
    expect(openTab(split, "e").right).toEqual(["c", "d", "e"]);
    const t = openTab(focusSide(split, "left"), "e");
    expect([t.left, t.shown.left, t.focus]).toEqual([["a", "b", "e"], "e", "left"]);
  });

  it("shows a file already open on its own side and focuses it", () => {
    const t = openTab(split, "b");
    expect(t).toEqual({ ...split, shown: { left: "b", right: "d" }, focus: "left" });
  });

  it("null shows the project's files on the left", () => {
    const t = openTab(split, null);
    expect([t.shown.left, t.shown.right, t.focus, isSplit(t)]).toEqual([null, "d", "left", true]);
  });

  it("focuses a side by a click; right only when split", () => {
    expect(focusedFile(focusSide(split, "left"))).toBe("a");
    expect(focusSide(opened("a"), "right")).toEqual(opened("a"));
  });

  it("closes within a side, showing that side's neighbour", () => {
    const t = closeTab(split, "d");
    expect([t.right, t.shown.right, focusedFile(t)]).toEqual([["c"], "c", "c"]);
    expect(closeTab(split, "a").shown.left).toBe("b");
  });

  it("closing a side's last tab goes back to one row with the other side's file", () => {
    const right = closeTab(closeTab(split, "c"), "d");
    expect(right).toEqual({ left: ["a", "b"], right: [], shown: { left: "a", right: null }, focus: "left" });
    const left = closeTab(closeTab(split, "a"), "b");
    expect(left).toEqual({ left: ["c", "d"], right: [], shown: { left: "d", right: null }, focus: "left" });
  });

  it("moves a tab to the other side, shown and focused there", () => {
    const t = moveTab(split, "c");
    expect(t).toEqual({ left: ["a", "b", "c"], right: ["d"], shown: { left: "c", right: "d" }, focus: "left" });
    const u = moveTab(split, "a");
    expect(u).toEqual({ left: ["b"], right: ["c", "d", "a"], shown: { left: "b", right: "a" }, focus: "right" });
    expect(allFiles(u).sort()).toEqual(["a", "b", "c", "d"]); // on one side at a time
  });

  it("moving from one side splits; moving a side's last tab joins the row", () => {
    const t = moveTab(opened("a", "b"), "a");
    expect(t).toEqual({ left: ["b"], right: ["a"], shown: { left: "b", right: "a" }, focus: "right" });
    expect(moveTab(t, "a")).toEqual({ left: ["b", "a"], right: [], shown: { left: "a", right: null }, focus: "left" });
    expect(moveTab(t, "b")).toEqual({ left: ["a", "b"], right: [], shown: { left: "b", right: null }, focus: "left" });
  });

  it("doesn't move the only tab of one side", () => {
    expect(canMove(opened("a"), "a")).toBe(false);
    expect(moveTab(opened("a"), "a")).toEqual(opened("a"));
    expect(moveTab(split, "nope")).toBe(split);
  });
});

describe("tab labels", () => {
  it("labels a tab by its name, with the folder when two share it", () => {
    expect(tabLabel("src/main.py", ["src/main.py", "README.md"])).toBe("main.py");
    expect(tabLabel("a/CONTEXT.md", ["a/CONTEXT.md", "b/CONTEXT.md"])).toBe("a/CONTEXT.md");
    expect(tabLabel("CONTEXT.md", ["CONTEXT.md", "b/CONTEXT.md"])).toBe("CONTEXT.md");
  });
});
