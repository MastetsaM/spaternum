// Moving cards by dragging (03-client_spec.md, Moving cards): the rules that need no screen. A mouse drags after
// 5 px; a finger has to hold still for 500 ms first (a plain swipe scrolls the board); the column under the pointer;
// how fast the board scrolls by itself near an edge; the optimistic move and its undo.
// The pointer handlers that use these live in screens/board/useCardDrag.ts.

import type { Card, Column } from "./board";

export const MOUSE_THRESHOLD = 5; // px a mouse moves before a press becomes a drag
export const HOLD_MS = 500; // a finger holds this long before the card lifts
export const HOLD_SLACK = 8; // px a finger may wander during the hold; more = a scroll
export const EDGE = 48; // px from the board's left or right edge where it scrolls by itself
export const MAX_EDGE_SPEED = 16; // px per frame at the very edge

export type PointerKind = "mouse" | "touch";

/** A pen behaves like a finger: it needs the hold too. */
export function pointerKind(pointerType: string): PointerKind {
  return pointerType === "mouse" ? "mouse" : "touch";
}

/**
 * What a press has become after moving `distance` px in `elapsed` ms: still waiting, a drag, or (finger only) a
 * scroll — moving more than the slack before the hold ends gives the gesture to the browser.
 */
export function pressState(kind: PointerKind, distance: number, elapsed: number): "wait" | "drag" | "scroll" {
  if (kind === "mouse") return distance > MOUSE_THRESHOLD ? "drag" : "wait";
  if (distance > HOLD_SLACK) return elapsed >= HOLD_MS ? "drag" : "scroll";
  return elapsed >= HOLD_MS ? "drag" : "wait";
}

export function distance(x0: number, y0: number, x1: number, y1: number): number {
  return Math.hypot(x1 - x0, y1 - y0);
}

export type ColumnRect = { id: Column; left: number; right: number; top: number; bottom: number };

/** The column under a point, or null between columns and outside the board. */
export function columnAt(x: number, y: number, rects: ColumnRect[]): Column | null {
  return rects.find((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)?.id ?? null;
}

/**
 * How many px per frame the board scrolls by itself while a card is dragged at `x`: negative near the left edge,
 * positive near the right, faster the closer, 0 elsewhere.
 */
export function edgeSpeed(x: number, left: number, right: number): number {
  if (right - left < EDGE * 2) return 0; // too narrow to tell the edges from the middle
  if (x < left + EDGE) return -Math.round((MAX_EDGE_SPEED * (left + EDGE - Math.max(x, left))) / EDGE);
  if (x > right - EDGE) return Math.round((MAX_EDGE_SPEED * (Math.min(x, right) - (right - EDGE))) / EDGE);
  return 0;
}

/** The column a drop moves the card to, or null when it does nothing (outside, or its own column). */
export function dropTarget(from: Column, over: Column | null): Column | null {
  return over && over !== from ? over : null;
}

/** The list with the card shown in its new column at once, before the server answers. */
export function moveOptimistic(cards: Card[], id: string, to: Column): Card[] {
  return cards.map((c) => (c.id === id ? { ...c, column: to } : c));
}

/**
 * The move taken back after the server refused it: the card returns to `from`, unless something newer (a reread)
 * already put it elsewhere than `to`.
 */
export function undoMove(cards: Card[], id: string, from: Column, to: Column): Card[] {
  return cards.map((c) => (c.id === id && c.column === to ? { ...c, column: from } : c));
}
