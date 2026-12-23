// The client and project lists of the entry form (money/02-entries_spec.md). Clients and projects are online only,
// so the last lists fetched are kept in localStorage (`money.pickers`) for the form to work offline on the phone.

import { ApiError } from "../api/client";
import type { Settings } from "../api/settings";
import { getClient, listClients, type Client } from "../clients/clients";
import { getProject, listProjects, type Project } from "../projects/projects";

export const PICKERS_KEY = "money.pickers";

export type PickerClient = { id: string; name: string };
export type PickerProject = { id: string; name: string; client_id: string | null };

export type Pickers = {
  clients: PickerClient[];
  projects: PickerProject[];
  /** "server" = fresh; "saved" = the last saved lists (savedAt says when); "none" = never saved and no server. */
  source: "server" | "saved" | "none";
  savedAt: string | null;
  /** Why the server's lists aren't shown, or why they couldn't be kept; null when all went well. */
  problem: string | null;
};

type Store = Pick<Storage, "getItem" | "setItem">;
type Fetch = {
  listClients: (s: Settings) => Promise<Client[]>;
  listProjects: (s: Settings) => Promise<Project[]>;
};
const SERVER: Fetch = { listClients, listProjects };

/** The saved lists; anything broken counts as never saved. */
export function readSaved(store: Store): { clients: PickerClient[]; projects: PickerProject[]; savedAt: string } | null {
  try {
    const data = JSON.parse(store.getItem(PICKERS_KEY) ?? "null");
    if (!data || !Array.isArray(data.clients) || !Array.isArray(data.projects) || typeof data.savedAt !== "string") return null;
    return { clients: data.clients, projects: data.projects, savedAt: data.savedAt };
  } catch {
    return null;
  }
}

/** Fetches both lists and keeps them; when the server can't be reached (or fails), the last saved lists are used. */
export async function loadPickers(settings: Settings, store: Store = localStorage, now = new Date(), fetch = SERVER): Promise<Pickers> {
  try {
    const [clients, projects] = await Promise.all([fetch.listClients(settings), fetch.listProjects(settings)]);
    const lists = {
      clients: clients.filter((c) => !c.archived_at).map(({ id, name }) => ({ id, name })),
      projects: projects.map(({ id, name, client_id }) => ({ id, name, client_id })),
    };
    const savedAt = now.toISOString();
    let problem: string | null = null;
    try {
      store.setItem(PICKERS_KEY, JSON.stringify({ ...lists, savedAt }));
    } catch (e) {
      problem = `Couldn't keep the lists on this device for offline use: ${e instanceof Error ? e.message : String(e)}`;
    }
    return { ...lists, source: "server", savedAt, problem };
  } catch (e) {
    const saved = readSaved(store);
    const problem = e instanceof ApiError && e.status !== 0 ? `Server error ${e.status}` : null;
    if (!saved) return { clients: [], projects: [], source: "none", savedAt: null, problem };
    return { ...saved, source: "saved", problem };
  }
}

/** The project picker: the picked client's projects first, then the rest, each by name. */
export function projectChoices(projects: PickerProject[], clientId: string | null): PickerProject[] {
  const byName = (a: PickerProject, b: PickerProject) => a.name.localeCompare(b.name);
  const mine = projects.filter((p) => clientId && p.client_id === clientId).sort(byName);
  return [...mine, ...projects.filter((p) => !mine.includes(p)).sort(byName)];
}

/**
 * The name of a linked client or project missing from the lists (archived, or newer than the saved lists):
 * asked from the server when online, else "Client (not on this device)".
 */
export async function linkedName(
  settings: Settings,
  kind: "client" | "project",
  id: string,
  get: { getClient: typeof getClient; getProject: typeof getProject } = { getClient, getProject },
): Promise<string> {
  try {
    if (kind === "project") return (await get.getProject(settings, id)).name;
    const client = await get.getClient(settings, id);
    return client.archived_at ? `${client.name} (archived)` : client.name;
  } catch {
    return kind === "client" ? "Client (not on this device)" : "Project (not on this device)";
  }
}

/** "Offline: lists from 23 Dec 2026" when the saved lists are used. */
export function savedLabel(savedAt: string): string {
  const day = new Date(savedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `Offline: lists from ${day}`;
}
