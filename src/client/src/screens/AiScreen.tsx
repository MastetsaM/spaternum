// The AI page (ai-menu_spec.md): the main chats and the ai/ library, laid out like a project page.
// Contract stage (ai-menu/00-contract_spec.md): the route and an empty screen; ai-menu/03-client_spec.md fills it.

import { Layout } from "../layout/Layout";

export function AiScreen() {
  return (
    <Layout title="AI">
      <p className="muted">Loading…</p>
    </Layout>
  );
}
