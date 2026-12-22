// The project page's Client part (clients_spec.md, Project page): a picker with None and every active
// client, plus the linked client when it's archived ("Acme (archived)"), and Open (↗) beside it: the
// client's page, or for an archived client the Archive page filtered to clients.

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { Settings } from "../api/settings";
import { clientHref, clientOptions, listClients, withLinkedClients, type Client } from "../clients/clients";

export function ProjectClient({
  settings,
  clientId,
  busy,
  onPick,
}: {
  settings: Settings;
  clientId: string | null | undefined;
  busy: boolean;
  onPick: (clientId: string | null) => void;
}) {
  const [clients, setClients] = useState<Client[]>([]);

  useEffect(() => {
    let current = true;
    listClients(settings)
      .then((active) => withLinkedClients(settings, active, [clientId]))
      .then((c) => current && setClients(c), () => {});
    return () => {
      current = false;
    };
  }, [clientId]);

  const linked = clients.find((c) => c.id === clientId);
  return (
    <>
      <h3 className="panel-label">Client</h3>
      <div className="project-client">
        <select value={clientId ?? ""} disabled={busy} onChange={(e) => onPick(e.target.value || null)} aria-label="Client">
          <option value="">None</option>
          {clientOptions(clientId, clients).map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        {linked && (
          <Link
            to={clientHref(linked)}
            title={linked.archived_at ? "Open in the Archive" : "Open the client"}
            aria-label={linked.archived_at ? "Open in the Archive" : "Open the client"}
          >
            <ExternalLink size={16} />
          </Link>
        )}
      </div>
    </>
  );
}
