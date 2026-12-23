import { describe, expect, it } from "vitest";
import type { Card } from "./board";
import { columnAt, dropTarget, edgeSpeed, moveOptimistic, pointerKind, pressState, undoMove, type ColumnRect } from "./drag";

describe("pressState", () => {
  it("a mouse drags after 5 px", () => {
    expect(pressState("mouse", 5, 0)).toBe("wait");
    expect(pressState("mouse", 6, 0)).toBe("drag");
  });
  it("a finger must hold 500 ms within 8 px", () => {
    expect(pressState("touch", 0, 499)).toBe("wait");
    expect(pressState("touch", 8, 500)).toBe("drag");
  });
  it("a finger moving more than 8 px before 500 ms scrolls", () => {
    expect(pressState("touch", 9, 200)).toBe("scroll");
    expect(pressState("touch", 9, 499)).toBe("scroll");
  });
  it("a pen behaves like a finger", () => {
    expect(pointerKind("pen")).toBe("touch");
    expect(pointerKind("touch")).toBe("touch");
    expect(pointerKind("mouse")).toBe("mouse");
  });
});

describe("columnAt", () => {
  const rects: ColumnRect[] = [
    { id: "backlog", left: 0, right: 100, top: 0, bottom: 500 },
    { id: "analysis", left: 110, right: 210, top: 0, bottom: 500 },
  ];
  it("finds the column under the point", () => {
    expect(columnAt(50, 10, rects)).toBe("backlog");
    expect(columnAt(110, 499, rects)).toBe("analysis");
  });
  it("is null between columns and outside", () => {
    expect(columnAt(105, 10, rects)).toBeNull();
    expect(columnAt(300, 10, rects)).toBeNull();
    expect(columnAt(50, 600, rects)).toBeNull();
    expect(columnAt(-1, 10, rects)).toBeNull();
  });
});

describe("edgeSpeed", () => {
  it("scrolls near the edges, faster closer", () => {
    expect(edgeSpeed(500, 0, 1000)).toBe(0);
    expect(edgeSpeed(0, 0, 1000)).toBe(-16);
    expect(edgeSpeed(24, 0, 1000)).toBe(-8);
    expect(edgeSpeed(1000, 0, 1000)).toBe(16);
    expect(edgeSpeed(1200, 0, 1000)).toBe(16);
    expect(edgeSpeed(976, 0, 1000)).toBe(8);
  });
  it("doesn't scroll a board too narrow to tell", () => expect(edgeSpeed(10, 0, 80)).toBe(0));
});

describe("drops", () => {
  it("does nothing on its own column or outside", () => {
    expect(dropTarget("backlog", "backlog")).toBeNull();
    expect(dropTarget("backlog", null)).toBeNull();
    expect(dropTarget("backlog", "done")).toBe("done");
  });
  const cards = [{ id: "a", column: "backlog" }, { id: "b", column: "ready" }] as Card[];
  it("moves the card at once and takes it back", () => {
    const moved = moveOptimistic(cards, "a", "done");
    expect(moved.map((c) => c.column)).toEqual(["done", "ready"]);
    expect(cards[0].column).toBe("backlog"); // not changed in place
    expect(undoMove(moved, "a", "backlog", "done").map((c) => c.column)).toEqual(["backlog", "ready"]);
  });
  it("leaves a card a reread already put elsewhere", () => {
    const reread = [{ id: "a", column: "review" }] as Card[];
    expect(undoMove(reread, "a", "backlog", "done")[0].column).toBe("review");
  });
});
