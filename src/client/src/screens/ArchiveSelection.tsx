// Archive page: the actions in the selection bar, Select all and Restore (select-several/02-archive-page_spec.md).
// Wired into ArchiveScreen by the contract; this stub has only Select all until 02 fills it.

import type { Settings } from "../api/settings";
import type { ArchivedItem } from "../archive/archive";

export type ArchiveSelectionProps = {
  settings: Settings;
  /** The selected rows, in list order. Their keys are `itemKey(item)` (archive/several.ts). */
  selected: ArchivedItem[];
  /** Select every row the current filter shows. */
  selectAll: () => void;
  /** Select exactly these keys. An empty list ends selecting. */
  set: (keys: string[]) => void;
  /** Drop these rows (by key) from the list, e.g. after they were restored. */
  removeRows: (keys: string[]) => void;
  /** Show a line on the page under the bar or filters; it stays after selecting ends. "" clears it. */
  notice: (text: string, error?: boolean) => void;
  /** End selecting. This unmounts the bar, and with it this component. */
  end: () => void;
};

export function ArchiveSelectionActions({ selectAll }: ArchiveSelectionProps) {
  return (
    <button type="button" onClick={selectAll}>
      Select all
    </button>
  );
}
