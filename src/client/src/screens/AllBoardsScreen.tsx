// All boards (agile-dashboard_spec.md, All boards): the cards of every active project in one board, in the
// Projects section, with a project and a feature filter and each card's project name (03-client_spec.md).

import { Layout } from "../layout/Layout";
import { BoardView } from "./board/BoardView";

export function AllBoardsScreen() {
  return (
    <Layout title="All boards" back="/projects">
      <BoardView project={null} />
    </Layout>
  );
}
