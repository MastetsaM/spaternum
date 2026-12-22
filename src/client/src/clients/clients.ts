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

/**
 * Adds the linked clients missing from the active list (archived ones, which `GET /api/clients`
 * leaves out), one request per missing id, not per project. A failed fetch is just left out.
 */
export async function withLinkedClients(
  settings: Settings,
  active: Client[],
  linkedIds: (string | null | undefined)[],
): Promise<Client[]> {
  const fetched = await Promise.all(
    missingClientIds(linkedIds, active).map((id) => getClient(settings, id).catch(() => null)),
  );
  return [...active, ...fetched.filter((c): c is Client => c !== null)];
}

/** The linked ids that aren't in the list, each once. */
export function missingClientIds(linkedIds: (string | null | undefined)[], clients: Client[]): string[] {
  const known = new Set(clients.map((c) => c.id));
  return [...new Set(linkedIds.filter((id): id is string => !!id && !known.has(id)))];
}

/** "Acme", or "Acme (archived)". */
export function clientLabel(client: Client): string {
  return client.archived_at ? `${client.name} (archived)` : client.name;
}

/**
 * The name a project shows for its client: "No client", its name ("Acme (archived)" when archived),
 * or "Client linked" when the client couldn't be loaded.
 */
export function clientName(clientId: string | null | undefined, clients: Client[] | null): string {
  if (!clientId) return "No client";
  const client = clients?.find((c) => c.id === clientId);
  return client ? clientLabel(client) : "Client linked";
}

/** The project page's picker: every active client, plus the linked one when it isn't active, so it isn't silently replaced. */
export function clientOptions(clientId: string | null | undefined, clients: Client[]): { id: string; label: string }[] {
  const options = clients.filter((c) => !c.archived_at).map((c) => ({ id: c.id, label: c.name }));
  if (clientId && !options.some((o) => o.id === clientId)) options.push({ id: clientId, label: clientName(clientId, clients) });
  return options;
}

/** Where Open (↗) goes: the client's page, or for an archived client the Archive page filtered to clients. */
export function clientHref(client: Client): string {
  return client.archived_at ? "/tools/archive?type=client" : `/clients/${client.id}`;
}
