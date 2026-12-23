// Dragging a card between columns with pointer events only (03-client_spec.md, Moving cards). The rules are in
// board/drag.ts; this wires them to the window's pointer events. A mouse drags after 5 px. A finger holds 500 ms
// first: moving earlier is a normal scroll (the browser takes the gesture and sends pointercancel), and once the
// card has lifted, touchmove is cancelled so the board stops scrolling under it.
// The drag ends with no move on pointercancel, Escape, the app going to the background, or the screen rotating.

import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { Card, Column } from "../../board/board";
import { columnAt, distance, dropTarget, edgeSpeed, HOLD_MS, HOLD_SLACK, pointerKind, pressState, type ColumnRect, type PointerKind } from "../../board/drag";

export type Ghost = { card: Card; x: number; y: number; over: Column | null };

type Press = {
  card: Card;
  kind: PointerKind;
  pointerId: number;
  el: HTMLElement;
  x0: number;
  y0: number;
  t0: number;
  x: number;
  y: number;
  lifted: boolean;
  over: Column | null;
  timer?: ReturnType<typeof setTimeout>;
  frame?: number;
};

type Options = {
  scroller: RefObject<HTMLElement | null>; // the row of columns, scrolled sideways near its edges
  columns: RefObject<Map<Column, HTMLElement>>; // each column's element, for the hit test
  onDrop: (card: Card, to: Column) => void;
  onEnd: () => void; // after every drag or press, dropped or not (a read waiting for the drop runs then)
};

export function useCardDrag(options: Options) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const opts = useRef(options);
  opts.current = options;
  // Made once: the window listeners must be the same functions when they're removed
  const [drag] = useState(() => makeDrag(opts, setGhost));
  useEffect(() => () => drag.end(false), [drag]);
  return {
    ghost,
    start: drag.start,
    /** Whether a drag is under way: reads wait until the drop. */
    active: drag.active,
    /** True right after a drop: the click it causes doesn't open the card. */
    swallowClick: drag.swallowClick,
  };
}

function makeDrag(opts: RefObject<Options>, setGhost: (g: Ghost | null) => void) {
  let press: Press | null = null;
  let justDropped = false; // the click that follows a drag's pointerup doesn't open the card

  const rects = (): ColumnRect[] =>
    [...(opts.current.columns.current?.entries() ?? [])].map(([id, el]) => {
      const r = el.getBoundingClientRect();
      return { id, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });

  const show = (p: Press) => {
    p.over = columnAt(p.x, p.y, rects());
    setGhost({ card: p.card, x: p.x, y: p.y, over: p.over });
  };

  const end = (drop: boolean) => {
    const p = press;
    if (!p) return;
    press = null;
    clearTimeout(p.timer);
    if (p.frame) cancelAnimationFrame(p.frame);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onCancel);
    document.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("visibilitychange", onCancel);
    setGhost(null);
    if (p.lifted) {
      justDropped = true;
      setTimeout(() => (justDropped = false), 0); // in case no click follows
      const to = drop ? dropTarget(p.card.column, p.over) : null;
      if (to) opts.current.onDrop(p.card, to);
    }
    opts.current.onEnd();
  };

  // Near an edge the board scrolls by itself, and the column under the still pointer changes with it
  const edgeScroll = () => {
    const p = press;
    const box = opts.current.scroller.current;
    if (!p || !p.lifted || !box) return;
    const r = box.getBoundingClientRect();
    const speed = edgeSpeed(p.x, r.left, r.right);
    if (speed) {
      box.scrollLeft += speed;
      show(p);
    }
    p.frame = requestAnimationFrame(edgeScroll);
  };

  const lift = (p: Press) => {
    p.lifted = true;
    try {
      p.el.setPointerCapture(p.pointerId);
    } catch {
      // the pointer is already gone: the next event ends the drag
    }
    if (p.kind === "touch") navigator.vibrate?.(30);
    show(p);
    p.frame = requestAnimationFrame(edgeScroll);
  };

  function onMove(e: globalThis.PointerEvent) {
    const p = press;
    if (!p || e.pointerId !== p.pointerId) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!p.lifted) {
      const state = pressState(p.kind, distance(p.x0, p.y0, p.x, p.y), performance.now() - p.t0);
      if (state === "scroll") return end(false);
      if (state === "wait") return;
      lift(p);
    }
    e.preventDefault();
    show(p);
  }
  function onUp(e: globalThis.PointerEvent) {
    if (press && e.pointerId === press.pointerId) end(true);
  }
  function onCancel() {
    end(false);
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") end(false);
  }
  function onTouchMove(e: TouchEvent) {
    if (press?.lifted && e.cancelable) e.preventDefault(); // the lifted card moves, not the board
  }

  const start = (e: PointerEvent<HTMLElement>, card: Card) => {
    if (press || (e.pointerType === "mouse" && e.button !== 0)) return;
    const p: Press = {
      card,
      kind: pointerKind(e.pointerType),
      pointerId: e.pointerId,
      el: e.currentTarget,
      x0: e.clientX,
      y0: e.clientY,
      t0: performance.now(),
      x: e.clientX,
      y: e.clientY,
      lifted: false,
      over: null,
    };
    press = p;
    if (p.kind === "touch") {
      p.timer = setTimeout(() => {
        if (press === p && !p.lifted && distance(p.x0, p.y0, p.x, p.y) <= HOLD_SLACK) lift(p);
      }, HOLD_MS);
    }
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onCancel); // the phone rotated
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("visibilitychange", onCancel);
  };

  return { start, end, active: () => press?.lifted === true, swallowClick: () => justDropped };
}
