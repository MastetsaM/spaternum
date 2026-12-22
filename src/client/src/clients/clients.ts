// The Clients section's data, minimal for now: name and notes (clients_spec.md). Online only,
// straight from the server, like Projects.

import { call } from "../api/client";
import type { components } from "../api/schema";
import type { Settings } from "../api/settings";

export type Client = components["schemas"]["Client"];

export function listClients(settings: Settings): Promise<Client[]> {
  return call(settings, "/api/clients");
}

export function getClient(settings: Settings, id: string): Promise<Client> {
  return call(settings, `/api/clients/${id}`);
}

export function createClient(settings: Settings, name: string, notes = ""): Promise<Client> {
  return call(settings, "/api/clients", { method: "POST", body: JSON.stringify({ name, notes }) });
}

export function changeClient(settings: Settings, id: string, fields: { name?: string; notes?: string }): Promise<Client> {
  return call(settings, `/api/clients/${id}`, { method: "PATCH", body: JSON.stringify(fields) });
}

export function archiveClient(settings: Settings, id: string): Promise<unknown> {
  return call(settings, `/api/clients/${id}/archive`, { method: "POST" });
}

/** The name a project shows for its client: "No client", the client's name, or "Client archived" when it isn't listed. */
export function clientName(clientId: string | null | undefined, clients: Client[] | null): string {
  if (!clientId) return "No client";
  if (!clients) return "Client linked"; // the list didn't load
  return clients.find((c) => c.id === clientId)?.name ?? "Client archived";
}
