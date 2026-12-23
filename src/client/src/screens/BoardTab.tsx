// A project's Board tab (agile-dashboard_spec.md): the project's kanban board, beside Files and the chats.
// PLACEHOLDER from the contract (00-contract_spec.md); 03-client_spec.md fills it with screens/board/.

import type { Project } from "../projects/projects";

export function BoardTab({ project }: { project: Project }) {
  return (
    <p className="muted" data-project={project.id}>
      The board is coming.
    </p>
  );
}
