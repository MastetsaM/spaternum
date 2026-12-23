// Selecting several rows in a list: the rules, as pure functions (select-several/00-contract_spec.md).
// A row is a string key, unique on the page. `order` is always the list as it is on screen right now,
// so a list that changed under a Shift-click (sync) uses the new order. Nothing here throws: unknown
// keys are ignored, and keys that left the screen drop out.

export type Selection = {
  /** Selected keys, in screen order. Selecting is on exactly while this is not empty. */
  selected: string[];
  /** The last clicked key: where a Shift-click range starts. */
  anchor: string | null;
};

export type Modifiers = { ctrl?: boolean; shift?: boolean };

/** Nothing selected. */
export function clear(): Selection {
  return { selected: [], anchor: null };
}

export function isSelecting(state: Selection | null | undefined): boolean {
  return Array.isArray(state?.selected) && state.selected.length > 0;
}

/** The order without duplicates (a key takes its first place) or non-string entries. */
function clean(order: readonly unknown[] | null | undefined): string[] {
  if (!Array.isArray(order)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of order) {
    if (typeof key === "string" && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

/** `keys` that are on screen, in screen order. */
function inOrder(keys: Iterable<string>, order: string[]): string[] {
  const set = new Set(keys);
  return order.filter((k) => set.has(k));
}

function selectedOf(state: Selection | null | undefined): string[] {
  return Array.isArray(state?.selected) ? state.selected.filter((k) => typeof k === "string") : [];
}

/** Adds or removes one key; the anchor becomes this key. A key not on screen changes nothing. */
export function toggle(state: Selection, key: string, order: readonly string[]): Selection {
  const list = clean(order);
  if (!list.includes(key)) return prune(state, list);
  const keys = new Set(selectedOf(state));
  if (keys.has(key)) keys.delete(key);
  else keys.add(key);
  return { selected: inOrder(keys, list), anchor: key };
}

/** Adds one key (never removes it); the anchor becomes this key. Used by long-press. */
export function add(state: Selection, key: string, order: readonly string[]): Selection {
  const list = clean(order);
  if (!list.includes(key)) return prune(state, list);
  return { selected: inOrder([...selectedOf(state), key], list), anchor: key };
}

/**
 * Adds every key between the anchor and `key`, both included, in either direction. Drops nothing.
 * With no anchor, or an anchor no longer on screen, it adds just `key`. The anchor becomes `key`.
 */
export function range(state: Selection, key: string, order: readonly string[]): Selection {
  const list = clean(order);
  const to = list.indexOf(key);
  if (to < 0) return prune(state, list);
  const from = state?.anchor == null ? -1 : list.indexOf(state.anchor);
  if (from < 0) return add(state, key, list);
  const [lo, hi] = from < to ? [from, to] : [to, from];
  return { selected: inOrder([...selectedOf(state), ...list.slice(lo, hi + 1)], list), anchor: key };
}

/**
 * What a click (or tap) on a row does. `null` = not selecting and a plain click: the caller lets the
 * row open as it always did. Shift → range; Ctrl (or Meta) → toggle; while selecting, a plain click
 * toggles.
 */
export function click(state: Selection, key: string, mods: Modifiers, order: readonly string[]): Selection | null {
  if (mods?.shift) return range(state, key, order);
  if (mods?.ctrl) return toggle(state, key, order);
  if (isSelecting(state)) return toggle(state, key, order);
  return null;
}

/** Drops keys no longer on screen, keeps screen order, drops the anchor if it's gone. */
export function prune(state: Selection, order: readonly string[]): Selection {
  const list = clean(order);
  const selected = inOrder(selectedOf(state), list);
  const anchor = state?.anchor != null && list.includes(state.anchor) ? state.anchor : null;
  return { selected, anchor };
}

/** Every key on screen. The anchor is kept if it's on screen. */
export function selectAll(order: readonly string[], state?: Selection): Selection {
  const list = clean(order);
  const anchor = state?.anchor != null && list.includes(state.anchor) ? state.anchor : null;
  return { selected: list, anchor };
}

/** Exactly these keys (those on screen, in screen order). The anchor is kept if still selected. */
export function setKeys(state: Selection, keys: readonly string[], order: readonly string[]): Selection {
  const list = clean(order);
  const selected = inOrder(clean(keys), list);
  const anchor = state?.anchor != null && selected.includes(state.anchor) ? state.anchor : null;
  return { selected, anchor };
}

/** True when two selections hold the same keys and anchor (so the hook can skip a needless update). */
export function same(a: Selection, b: Selection): boolean {
  return a.anchor === b.anchor && a.selected.length === b.selected.length && a.selected.every((k, i) => k === b.selected[i]);
}
