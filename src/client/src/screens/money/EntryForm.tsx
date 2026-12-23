// The quick entry form: a new entry (id "new") or an existing one. Stub; filled by 02-entries.
// Props are fixed by the contract (money/00-contract_spec.md); onDone() leaves the form (saved or cancelled).

import type { Book } from "../../money/types";

export type EntryFormProps = { id: "new" | string; book: Book; month: string; onDone: () => void };

export function EntryForm(_props: EntryFormProps) {
  return <p className="muted">Loading…</p>;
}
