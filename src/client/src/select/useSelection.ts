// Selecting several rows in a list, for a screen: the state, the PC clicks (Ctrl, Shift), the phone's
// long-press, Esc and Back (select-several/00-contract_spec.md). The rules are in selection.ts; this
// hook only wires them to events and history. It does no I/O.
//
// History: when selecting starts, one entry is pushed (same address, `state: { selecting: n }`), so
// the phone's Back ends selecting instead of leaving the page. When selecting ends any other way, the
// hook steps back over that entry if it's still the current one. A link followed while selecting
// replaces the entry instead of pushing on top of it. Either way, history is left as it was before.

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type HTMLAttributes, type MouseEvent, type PointerEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { add, clear, click, prune, range, same, selectAll, setKeys, toggle, type Selection } from "./selection";

/** Long-press: held this long without moving further than SLOP_PX starts selecting (touch and pen only). */
export const PRESS_MS = 500;
export const SLOP_PX = 10;
/** After a long-press, a click arriving this soon after the finger lifts is the press's own click. */
const SWALLOW_MS = 400;

let lastToken = 0; // tells our pushed history entries apart

export type RowProps = HTMLAttributes<HTMLElement> & { "data-select-row": string };
export type CheckboxProps = {
  type: "checkbox";
  className: string;
  checked: boolean;
  "aria-label": string;
  "data-select-check": string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
};

export type SelectionApi = {
  /** True while at least one row is selected. */
  selecting: boolean;
  /** Selected keys, in screen order; only keys that are on screen. */
  selected: string[];
  count: number;
  isSelected: (key: string) => boolean;
  /** Spread on the row's `<li>`. */
  rowProps: (key: string) => RowProps;
  /** Spread on an `<input>` placed before the row's link (not inside it). `label` is the row's title. */
  checkboxProps: (key: string, label: string) => CheckboxProps;
  /** Selects every row on screen. */
  selectAll: () => void;
  /** Selects exactly these keys (those on screen). An empty list ends selecting. */
  set: (keys: string[]) => void;
  /** Ends selecting (history as above). */
  end: () => void;
};

type Pushed = { token: number; key: string | null /* null until the pushed entry is current */ };
type Press = { x: number; y: number; timer: ReturnType<typeof setTimeout> };

const stateToken = (state: unknown): number | null => {
  const n = (state as { selecting?: unknown } | null)?.selecting;
  return typeof n === "number" ? n : null;
};

/** `order`: the keys of the rows on screen right now, in screen order. */
export function useSelection(orderIn: readonly string[]): SelectionApi {
  const list = Array.isArray(orderIn) ? orderIn.filter((k) => typeof k === "string") : [];
  const signature = list.join("\n");
  const order = useMemo(() => list, [signature]); // a new array only when the keys change
  const [raw, setRaw] = useState<Selection>(clear);
  const state = useMemo(() => prune(raw, order), [raw, order]); // rows that left the screen are never shown selected
  const selecting = state.selected.length > 0;

  const orderRef = useRef(order);
  orderRef.current = order;
  const stateRef = useRef(state);
  stateRef.current = state;
  const location = useLocation();
  const locationRef = useRef(location);
  locationRef.current = location;
  const navigate = useNavigate();
  const pushed = useRef<Pushed | null>(null);
  const backWhenArrived = useRef<number | null>(null); // ended before our pushed entry became current
  const press = useRef<Press | null>(null);
  const swallow = useRef<"pressed" | number | null>(null); // "pressed" while held, then a deadline

  // Keep the stored state pruned too, so a row that leaves and comes back isn't selected again
  useEffect(() => {
    if (!same(raw, state)) setRaw(state);
  }, [raw, state]);

  // Start: push our entry. End (however it happened): step back over it if it's still current.
  useEffect(() => {
    if (selecting && !pushed.current) {
      const token = ++lastToken;
      pushed.current = { token, key: null };
      const { pathname, search } = locationRef.current;
      navigate({ pathname, search }, { state: { selecting: token } });
    } else if (!selecting && pushed.current) {
      const ours = pushed.current;
      pushed.current = null;
      if (ours.key === null) backWhenArrived.current = ours.token;
      else if (ours.key === locationRef.current.key) navigate(-1);
    }
  }, [selecting, navigate]);

  // The address changed: our entry arrived, or we left it (Back, a link) → selecting ends, no history step
  useEffect(() => {
    const token = stateToken(location.state);
    if (backWhenArrived.current !== null && token === backWhenArrived.current) {
      backWhenArrived.current = null;
      navigate(-1);
      return;
    }
    const ours = pushed.current;
    if (!ours) return;
    if (ours.key === null && token === ours.token) {
      ours.key = location.key;
      return;
    }
    if (location.key !== ours.key) {
      pushed.current = null;
      setRaw(clear());
    }
  }, [location.key, location.state, navigate]);

  // Esc ends selecting
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setRaw(clear());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);

  // A link followed while selecting (up a folder, the tree, the sections) replaces our entry
  useEffect(() => {
    if (!selecting) return;
    const onClick = (e: globalThis.MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const target = e.target;
      if (!(target instanceof Element) || target.closest("[data-select-row]")) return; // rows handle their own clicks
      const link = target.closest("a[href]");
      const href = link?.getAttribute("href") ?? "";
      if (!href.startsWith("#/") || (link?.getAttribute("target") ?? "_self") !== "_self") return;
      if (!pushed.current || pushed.current.key !== locationRef.current.key) return;
      e.preventDefault(); // React Router's Link then does nothing
      navigate(href.slice(1), { replace: true });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [selecting, navigate]);

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);

  const release = () => {
    cancelPress();
    if (swallow.current === "pressed") swallow.current = Date.now() + SWALLOW_MS;
  };
  const swallowing = () => {
    const s = swallow.current;
    swallow.current = null;
    return s === "pressed" || (typeof s === "number" && Date.now() < s);
  };

  const isSelected = (key: string) => state.selected.includes(key);

  const rowProps = (key: string): RowProps => {
    const on = isSelected(key);
    return {
      "data-select-row": key,
      className: `select-row${selecting ? " selecting" : ""}${on ? " selected" : ""}`,
      "aria-selected": on,
      // Capture: decided before the row's link sees the click, so a selecting click never opens it
      onClickCapture: (e: MouseEvent) => {
        if (swallowing()) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.target instanceof Element && e.target.closest("[data-select-check]")) return; // the checkbox does it
        const mods = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey };
        if (click(stateRef.current, key, mods, orderRef.current) === null) return; // opens as always
        e.preventDefault();
        e.stopPropagation();
        setRaw((s) => click(s, key, mods, orderRef.current) ?? s);
      },
      onPointerDown: (e: PointerEvent) => {
        cancelPress();
        swallow.current = null;
        if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
        const timer = setTimeout(() => {
          press.current = null;
          swallow.current = "pressed";
          setRaw((s) => add(s, key, orderRef.current));
        }, PRESS_MS);
        press.current = { x: e.clientX, y: e.clientY, timer };
      },
      onPointerMove: (e: PointerEvent) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP_PX) cancelPress(); // scrolling, not pressing
      },
      onPointerUp: release,
      onPointerCancel: release,
      onContextMenu: (e: MouseEvent) => e.preventDefault(), // no Android menu on a long-press
    };
  };

  const checkboxProps = (key: string, label: string): CheckboxProps => ({
    type: "checkbox",
    className: "select-check",
    checked: isSelected(key),
    "aria-label": `Select ${label}`,
    "data-select-check": "",
    onChange: (e) => {
      const shift = (e.nativeEvent as globalThis.MouseEvent | undefined)?.shiftKey === true;
      setRaw((s) => (shift ? range(s, key, orderRef.current) : toggle(s, key, orderRef.current)));
    },
  });

  return {
    selecting,
    selected: state.selected,
    count: state.selected.length,
    isSelected,
    rowProps,
    checkboxProps,
    selectAll: () => setRaw((s) => selectAll(orderRef.current, s)),
    set: (keys) => setRaw((s) => setKeys(s, Array.isArray(keys) ? keys : [], orderRef.current)),
    end: () => setRaw(clear()),
  };
}
