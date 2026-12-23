import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import type { Client } from "../clients/clients";
import type { Project } from "../projects/projects";
import { linkedName, loadPickers, PICKERS_KEY, projectChoices, readSaved, savedLabel } from "./pickers";

const settings = { server: "http://x", token: "t" };
const T = "2026-12-01T10:00:00Z";
const now = new Date("2026-12-23T12:00:00Z");

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
}

const client = (id: string, name: string, archived_at: string | null = null): Client =>
  ({ id, name, notes: "", created_at: T, updated_at: T, archived_at }) as Client;
const project = (id: string, name: string, client_id: string | null): Project =>
  ({ id, name, description: "", status: "active", folder: id, client_id, created_at: T, updated_at: T }) as Project;

const online = {
  listClients: async () => [client("c1", "Acme"), client("c2", "Old", T)],
  listProjects: async () => [project("p1", "Site", "c1"), project("p2", "App", null)],
};
const offline = {
  listClients: async (): Promise<Client[]> => {
    throw new ApiError(0, "server not reachable");
  },
  listProjects: async (): Promise<Project[]> => {
    throw new ApiError(0, "server not reachable");
  },
};

describe("loadPickers", () => {
  it("online: fresh active lists, saved for later", async () => {
    const store = memory();
    const got = await loadPickers(settings, store, now, online);
    expect(got).toEqual({
      clients: [{ id: "c1", name: "Acme" }],
      projects: [
        { id: "p1", name: "Site", client_id: "c1" },
        { id: "p2", name: "App", client_id: null },
      ],
      source: "server",
      savedAt: now.toISOString(),
      problem: null,
    });
    expect(readSaved(store)).toEqual({ clients: got.clients, projects: got.projects, savedAt: now.toISOString() });
  });

  it("offline: the saved lists", async () => {
    const store = memory();
    await loadPickers(settings, store, now, online);
    const got = await loadPickers(settings, store, new Date(), offline);
    expect(got.source).toBe("saved");
    expect(got.savedAt).toBe(now.toISOString());
    expect(got.clients).toEqual([{ id: "c1", name: "Acme" }]);
    expect(got.problem).toBeNull();
  });

  it("nothing saved and offline: empty, flagged", async () => {
    expect(await loadPickers(settings, memory(), now, offline)).toEqual({
      clients: [],
      projects: [],
      source: "none",
      savedAt: null,
      problem: null,
    });
  });

  it("a server error falls back too, and says so", async () => {
    const failing = { ...online, listProjects: async (): Promise<Project[]> => Promise.reject(new ApiError(500, "boom")) };
    const got = await loadPickers(settings, memory(), now, failing);
    expect(got).toMatchObject({ source: "none", problem: "Server error 500" });
  });

  it("broken saved data counts as never saved", async () => {
    const store = memory({ [PICKERS_KEY]: "{oops" });
    expect((await loadPickers(settings, store, now, offline)).source).toBe("none");
    store.data[PICKERS_KEY] = JSON.stringify({ clients: "x" });
    expect(readSaved(store)).toBeNull();
  });

  it("storage full: the lists are still shown, with the problem", async () => {
    const store = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } };
    const got = await loadPickers(settings, store, now, online);
    expect(got.source).toBe("server");
    expect(got.clients).toHaveLength(1);
    expect(got.problem).toContain("QuotaExceededError");
  });
});

describe("helpers", () => {
  it("the picked client's projects come first", () => {
    const list = [
      { id: "a", name: "Zeta", client_id: "c1" },
      { id: "b", name: "Alpha", client_id: null },
      { id: "c", name: "Beta", client_id: "c1" },
    ];
    expect(projectChoices(list, "c1").map((p) => p.id)).toEqual(["c", "a", "b"]);
    expect(projectChoices(list, null).map((p) => p.id)).toEqual(["b", "c", "a"]);
  });

  it("a linked name from the server, or 'not on this device'", async () => {
    const get = {
      getClient: async () => client("c2", "Old", T),
      getProject: async () => project("p9", "Gone", null),
    };
    expect(await linkedName(settings, "client", "c2", get)).toBe("Old (archived)");
    expect(await linkedName(settings, "project", "p9", get)).toBe("Gone");
    const down = { getClient: () => Promise.reject(new ApiError(0, "")), getProject: () => Promise.reject(new ApiError(404, "")) };
    expect(await linkedName(settings, "client", "c2", down)).toBe("Client (not on this device)");
    expect(await linkedName(settings, "project", "p9", down)).toBe("Project (not on this device)");
  });

  it("savedLabel", () => {
    expect(savedLabel("2026-12-23T12:00:00Z")).toBe("Offline: lists from 23 Dec 2026");
  });
});
