// A project's files as the project page shows them (projects_spec.md, Project page):
// the flat list from the server turned into a tree, which files open, and reading one.

import { ApiError, call } from "../api/client";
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

export type FileKind = "md" | "pdf" | "image" | "audio" | "video" | "other";

// What the webview shows by itself, by extension. Everything else is tried as text (asText).
const MEDIA: Record<string, [FileKind, string]> = {
  png: ["image", "image/png"],
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  gif: ["image", "image/gif"],
  webp: ["image", "image/webp"],
  avif: ["image", "image/avif"],
  bmp: ["image", "image/bmp"],
  ico: ["image", "image/x-icon"],
  svg: ["image", "image/svg+xml"],
  mp3: ["audio", "audio/mpeg"],
  wav: ["audio", "audio/wav"],
  ogg: ["audio", "audio/ogg"],
  opus: ["audio", "audio/ogg"],
  m4a: ["audio", "audio/mp4"],
  flac: ["audio", "audio/flac"],
  mp4: ["video", "video/mp4"],
  webm: ["video", "video/webm"],
  mov: ["video", "video/quicktime"],
};

/** Which reader opens a file: markdown, PDF, picture, sound, video, or "other" (text if it is text). */
export function fileKind(path: string): { kind: FileKind; type?: string } {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md")) return { kind: "md" };
  if (lower.endsWith(".pdf")) return { kind: "pdf" };
  const dot = lower.lastIndexOf(".");
  const media = dot > lower.lastIndexOf("/") ? MEDIA[lower.slice(dot + 1)] : undefined;
  return media ? { kind: media[0], type: media[1] } : { kind: "other" };
}

/** The most text the reader shows; past it, only the start. */
export const MAX_TEXT = 2 * 1024 * 1024;

/**
 * A file's bytes as text, or null if they aren't text. Found by content, not by name, so code in
 * any language, config files and files without an extension all open: a NUL byte in the first
 * 8 KB means binary (zip, docx, exe, images), as git and grep decide it.
 */
export function asText(bytes: Uint8Array): { text: string; cut: boolean } | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  const cut = bytes.length > MAX_TEXT;
  return { text: new TextDecoder().decode(cut ? bytes.subarray(0, MAX_TEXT) : bytes), cut };
}

/** The folders on the way to a file, so the tree can show it: "a/b/c.md" → ["a", "a/b"]. */
export function parentFolders(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/**
 * The AI library's id in the client and in live events (ai-menu_spec.md): it has its own routes, /api/ai, and isn't a
 * project row. Project ids are UUIDs, so "ai" never names one.
 */
export const AI_ID = "ai";

/** Where a repo's files are asked: the AI library's own routes, or a project's. */
export function repoApi(projectId: string): string {
  return projectId === AI_ID ? "/api/ai" : `/api/projects/${projectId}`;
}

/** A file's raw bytes. Not through call(): the answer isn't JSON. */
export async function readFile(settings: Settings, projectId: string, path: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(
      `${settings.server}${repoApi(projectId)}/file?path=${encodeURIComponent(path)}`,
      // no-store: always ask the server, never a cached copy (projects_spec.md, Live updates)
      { headers: { Authorization: `Bearer ${settings.token}` }, cache: "no-store" },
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

/** A file's version (X-Version) only, without its bytes: to compare with an open edit, which stays as it is. */
export async function readVersion(settings: Settings, projectId: string, path: string): Promise<string> {
  const response = await readFile(settings, projectId, path);
  void response.body?.cancel().catch(() => {});
  return response.headers.get("X-Version") ?? "";
}

/**
 * Save an edited text file (projects_spec.md, Editing): the server commits it, unless it changed
 * since `base` (the X-Version it was read with); then a 409. Answers the new version.
 */
export async function saveFile(settings: Settings, projectId: string, path: string, text: string, base: string): Promise<string> {
  const query = new URLSearchParams({ path, base });
  const saved = await call<{ version: string }>(settings, `${repoApi(projectId)}/file?${query}`, {
    method: "PUT",
    body: text,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
  return saved.version;
}

/** A text box only has "\n": a file that used "\r\n" (Windows) keeps it, so a save doesn't change every line. */
export function keepLineEnds(edited: string, original: string): string {
  return original.includes("\r\n") ? edited.replace(/\r?\n/g, "\r\n") : edited;
}
