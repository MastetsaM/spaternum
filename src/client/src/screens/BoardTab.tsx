// A project's Board tab (agile-dashboard_spec.md): the project's kanban board, beside Files and the chats.
// The board itself is screens/board/BoardView.tsx (03-client_spec.md), shared with All boards.

import type { Project } from "../projects/projects";
import { BoardView } from "./board/BoardView";

export function BoardTab({ project }: { project: Project }) {
  return <BoardView project={project} />;
}
