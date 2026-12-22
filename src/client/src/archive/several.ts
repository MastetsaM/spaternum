// Several Archive page rows selected at once (select-several/02-archive-page_spec.md). The contract put
// only the row key here; restoring several is added by 02. Nothing here looks at `type`, so a type
// from a new module is selectable with no change.

import type { ArchivedItem } from "./archive";

/** The selection key of an Archive page row: `<module>:<id>`, so the same id in two modules stays apart. */
export const itemKey = (item: Pick<ArchivedItem, "module" | "id">) => `${item.module}:${item.id}`;
