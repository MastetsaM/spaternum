// A project's files as the project page shows them (projects_spec.md, Project page):
// the flat list from the server turned into a tree, which files open, and reading one.

import { ApiError } from "../api/client";
import type { Settings } from "../api/settings";
import { markOffline, markTokenRejected } from "../sync/status";
import type { TreeEntry } from "./projects";

export type TreeNode = { name: string; path: string; kind: "file" | "folder"; children: TreeNode[] };

/** The server's sorted flat list → nested nodes; in each folder, folders first, then files, by name. */
export function buildTree(entries: TreeEntry[]): TreeNode[] {
  const root: TreeNode[] = [];
  const folders = new Map<string, TreeNode[]>([["", root]]);
  for (const entry of [...entries].sort((a, b) => a.path.split("/").length - b.path.split("/").length)) {
    const cut = entry.path.lastIndexOf("/");
    const parent = folders.get(cut < 0 ? "" : entry.path.slice(0, cut));
    if (!parent) continue; // its folder wasn't listed: skip rather than guess
    const node: TreeNode = { name: entry.path.slice(cut + 1), path: entry.path, kind: entry.kind, children: [] };
    parent.push(node);
    if (entry.kind === "folder") folders.set(entry.path, node.children);
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1));
    nodes.forEach((n) => sort(n.children));
  };
  sort(root);
  return root;
}

/** Which reader opens a file: markdown, PDF, or none (listed but doesn't open). */
export function fileKind(path: string): "md" | "pdf" | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md")) return "md";
  if (lower.endsWith(".pdf")) return "pdf";
  return null;
}

/** The folders on the way to a file, so the tree can show it: "a/b/c.md" → ["a", "a/b"]. */
export function parentFolders(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** A file's raw bytes. Not through call(): the answer isn't JSON. */
export async function readFile(settings: Settings, projectId: string, path: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(
      `${settings.server}/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`,
      { headers: { Authorization: `Bearer ${settings.token}` } },
    );
  } catch {
    markOffline();
    throw new ApiError(0, "server not reachable");
  }
  if (response.status === 401) {
    markTokenRejected();
    throw new ApiError(401, "token rejected");
  }
  if (!response.ok) throw new ApiError(response.status, await response.text());
  return response;
}
