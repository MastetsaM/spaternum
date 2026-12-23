// All boards (agile-dashboard_spec.md, All boards): the cards of every active project in one board, in the
// Projects section. PLACEHOLDER from the contract (00-contract_spec.md); 03-client_spec.md fills it.

import { Layout } from "../layout/Layout";

export function AllBoardsScreen() {
  return (
    <Layout title="All boards" back="/projects">
      <p className="muted">The board is coming.</p>
    </Layout>
  );
}
