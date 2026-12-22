// Which files a project has open as tabs (projects_spec.md, Project page), kept per project while
// the app runs. The address (?file=) says which one is shown; this list is the tabs.

const open = new Map<string, string[]>();

export function openFiles(projectId: string): string[] {
  return open.get(projectId) ?? [];
}

/** The file joins the tabs, at the end, unless it's already open. Answers the tabs. */
export function addFile(projectId: string, path: string): string[] {
  const list = openFiles(projectId);
  const next = list.includes(path) ? list : [...list, path];
  open.set(projectId, next);
  return next;
}

/** Closes a tab. Answers the tabs, and the file to show if the closed one was shown: the tab to its right, else to its left, else none. */
export function closeFile(projectId: string, path: string, shown: string | null): { files: string[]; show: string | null } {
  const list = openFiles(projectId);
  const at = list.indexOf(path);
  const files = list.filter((p) => p !== path);
  open.set(projectId, files);
  if (shown !== path) return { files, show: shown };
  return { files, show: files[at] ?? files[at - 1] ?? null };
}

/** A tab's label: the file's name, with its folder when another open file has the same name. */
export function tabLabel(path: string, files: string[]): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const twins = files.filter((p) => p !== path && (p === name || p.endsWith("/" + name)));
  if (!twins.length) return name;
  const parts = path.split("/");
  return parts.length > 1 ? parts.slice(-2).join("/") : name;
}
