// The Projects section's data: online only, straight from the server (projects_spec.md, API).
// Display rules live here as small functions so they can be tested without the UI.

import { ApiError, call } from "../api/client";
import type { components } from "../api/schema";
import type { Settings } from "../api/settings";

export type Project = components["schemas"]["Project"];
export type Status = Project["status"];
export type TreeEntry = components["schemas"]["TreeEntry"];

export const STATUSES: { status: Status; label: string }[] = [
  { status: "active", label: "Active" },
  { status: "paused", label: "Paused" },
  { status: "live", label: "Live" },
  { status: "done", label: "Done" },
];

export function statusLabel(status: Status): string {
  return STATUSES.find((s) => s.status === status)?.label ?? status;
}

/** ISO time → "2026-12-11" in the device's local time. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** What to show when a call fails. 401 is handled by the app (it opens the settings). */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError && e.status === 0) return "Projects need the server — it isn't reachable.";
  if (e instanceof ApiError) {
    try {
      const detail = JSON.parse(e.message).detail;
      if (typeof detail === "string") return detail; // e.g. a folder name already used
    } catch {
      // not JSON: fall through
    }
    return `Server error ${e.status}`;
  }
  return String(e);
}

export function listProjects(settings: Settings): Promise<Project[]> {
  return call(settings, "/api/projects");
}

export function getProject(settings: Settings, id: string): Promise<Project> {
  return call(settings, `/api/projects/${id}`);
}

export function createProject(settings: Settings, name: string, description: string): Promise<Project> {
  return call(settings, "/api/projects", { method: "POST", body: JSON.stringify({ name, description }) });
}

export function changeProject(
  settings: Settings,
  id: string,
  fields: { name?: string; description?: string; status?: Status; client_id?: string | null },
): Promise<Project> {
  return call(settings, `/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(fields) });
}

export function archiveProject(settings: Settings, id: string): Promise<unknown> {
  return call(settings, `/api/projects/${id}/archive`, { method: "POST" });
}

/** Import (projects_spec.md, Import): a zip from any device, or a git bundle the PC makes from a folder. */
export type ImportKind = "zip" | "bundle";

/** The suggested name: "Old Thesis.zip" → "Old Thesis", "/home/me/code/spaternum/" → "spaternum". */
export function importName(fileOrPath: string): string {
  const last = fileOrPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return last.replace(/\.zip$/i, "");
}

export function importProject(
  settings: Settings,
  name: string,
  description: string,
  kind: ImportKind,
  body: Blob | ArrayBuffer,
): Promise<Project> {
  const query = new URLSearchParams({ name, description, kind });
  return call(settings, `/api/projects/import?${query}`, {
    method: "POST",
    body,
    headers: { "Content-Type": kind === "zip" ? "application/zip" : "application/x-git-bundle" },
  });
}
