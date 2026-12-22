// Which files a project has open as tabs (projects_spec.md, Project page, Several files open), kept
// per project while the app runs. On the PC the main area can be split in two sides, as in code
// editors, each with its own tabs; a file is open on one side at a time. The address (?file=) is the
// file shown on the focused side (the side last clicked). These are the rules; the screens wire them.

export type Side = "left" | "right";

export type Tabs = {
  left: string[]; // one side: every tab is here
  right: string[]; // empty = not split
  shown: Record<Side, string | null>; // each side's shown file; null on the left = the project's files
  focus: Side; // the side last clicked
};

export const NO_TABS: Tabs = { left: [], right: [], shown: { left: null, right: null }, focus: "left" };

const other = (side: Side): Side => (side === "left" ? "right" : "left");

export const isSplit = (t: Tabs) => t.right.length > 0;

/** Every open file, left side first: tab labels look at all of them. */
export const allFiles = (t: Tabs) => [...t.left, ...t.right];

/** The file the address names: the one shown on the focused side. */
export const focusedFile = (t: Tabs) => t.shown[t.focus];

export function sideOf(t: Tabs, path: string): Side | null {
  if (t.left.includes(path)) return "left";
  if (t.right.includes(path)) return "right";
  return null;
}

/** Back to one side: every tab in one row, left's first; the focused side's file stays shown. */
function unsplit(t: Tabs): Tabs {
  return { left: allFiles(t), right: [], shown: { left: t.shown[t.focus], right: null }, focus: "left" };
}

/** Takes a tab off its side; the side shows the tab to its right, else to its left. A side left empty ends the split. */
function takeOut(t: Tabs, path: string, side: Side): Tabs {
  const list = t[side];
  const at = list.indexOf(path);
  const rest = list.filter((p) => p !== path);
  const shown = t.shown[side] === path ? (rest[at] ?? rest[at - 1] ?? null) : t.shown[side];
  const next: Tabs = { ...t, [side]: rest, shown: { ...t.shown, [side]: shown } };
  if (isSplit(t) && !rest.length) return unsplit({ ...next, focus: other(side) });
  return next;
}

/**
 * Shows a file, as the address asks (a click in the tree, on a tab, or back). Already open: shown on
 * its side, which gets the focus. Not open: it joins the focused side, at the end. null shows the
 * project's files on the left.
 */
export function openTab(t: Tabs, path: string | null): Tabs {
  if (path === null) return { ...t, shown: { ...t.shown, left: null }, focus: "left" };
  const side = sideOf(t, path) ?? t.focus;
  const list = t[side].includes(path) ? t[side] : [...t[side], path];
  return { ...t, [side]: list, shown: { ...t.shown, [side]: path }, focus: side };
}

/** Closes a tab. If it was shown, its side shows its neighbour; a side's last tab closing goes back to one side. */
export function closeTab(t: Tabs, path: string): Tabs {
  const side = sideOf(t, path);
  return side ? takeOut(t, path, side) : t;
}

/**
 * Moves a tab to the other side, where it's shown and focused. On one side this splits (when another
 * tab stays on the left); moving a side's last tab away goes back to one side.
 */
export function moveTab(t: Tabs, path: string): Tabs {
  const from = sideOf(t, path);
  if (!from || !canMove(t, path)) return t;
  const to = other(from);
  const out = takeOut(t, path, from);
  if (!isSplit(out) && isSplit(t)) {
    // the side it left is empty: one side, this file shown, at the end of the row
    return { ...out, left: [...out.left, path], shown: { left: path, right: null }, focus: "left" };
  }
  return { ...out, [to]: [...out[to], path], shown: { ...out.shown, [to]: path }, focus: to };
}

/** On one side a tab moves only if another stays behind (else nothing would split). */
export const canMove = (t: Tabs, path: string) => isSplit(t) || (t.left.includes(path) && t.left.length > 1);

/** The side by side button is there when split, or with a file shown and two or more open. */
export const canSplit = (t: Tabs) => isSplit(t) || (t.shown.left !== null && t.left.length > 1);

/** Side by side: the shown file moves to a new right side. Pressed again: back to one side. */
export function toggleSplit(t: Tabs): Tabs {
  if (isSplit(t)) return unsplit(t);
  return canSplit(t) ? moveTab(t, t.shown.left!) : t;
}

/** A click on a side: it becomes the focused one (the address follows its shown file). */
export function focusSide(t: Tabs, side: Side): Tabs {
  return side === "right" && !isSplit(t) ? t : { ...t, focus: side };
}

const kept = new Map<string, Tabs>();

export const loadTabs = (projectId: string): Tabs => kept.get(projectId) ?? NO_TABS;
export const keepTabs = (projectId: string, t: Tabs) => void kept.set(projectId, t);

/** A tab's label: the file's name, with its folder when another open file has the same name. */
export function tabLabel(path: string, files: string[]): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const twins = files.filter((p) => p !== path && (p === name || p.endsWith("/" + name)));
  if (!twins.length) return name;
  const parts = path.split("/");
  return parts.length > 1 ? parts.slice(-2).join("/") : name;
}
