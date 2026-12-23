// Archive page: the actions in the selection bar, Select all and Restore (select-several/02-archive-page_spec.md).
// Wired into ArchiveScreen by the contract. The rules (one call at a time, what counts as done, the
// summary line) are in archive/several.ts; this only runs them and shows where it got to.
// The summary goes through `notice`, which ArchiveScreen shows on the page, because when the run ends
// selecting (all restored, or ✕/Esc/Back) this component is already gone.

import { useEffect, useRef, useState } from "react";
import type { Settings } from "../api/settings";
import { restore, type ArchivedItem } from "../archive/archive";
import { itemKey, restoreSeveral, summary, toKeep, toRemove } from "../archive/several";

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

export function ArchiveSelectionActions({ settings, selected, selectAll, set, removeRows, notice }: ArchiveSelectionProps) {
  const [progress, setProgress] = useState<{ n: number; total: number } | null>(null); // null = not running
  const [left, setLeft] = useState<string | null>(null); // keys kept by the last run: Restore reads "Retry" for them
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; // ✕, Esc, Back or leaving the page: the run stops after the current call
    };
  }, []);

  const keys = selected.map(itemKey).join("\n");
  const retry = left !== null && left === keys;

  async function onRestore() {
    const items = [...selected];
    if (items.length === 0 || progress) return;
    notice("");
    setProgress({ n: 0, total: items.length });
    let text: string;
    let error: boolean;
    let remove: string[] = [];
    let keep: string[] = [];
    try {
      const run = await restoreSeveral(
        items,
        (item) => restore(settings, item),
        (n, total) => mounted.current && setProgress({ n, total }),
        () => !mounted.current,
      );
      ({ text, error } = summary(run));
      remove = toRemove(run);
      keep = toKeep(run);
    } catch (e) {
      // restoreSeveral catches every call's error; this is only for a bug in it. Nothing is removed.
      text = `Restoring stopped: ${String(e)}`;
      error = true;
      keep = items.map(itemKey);
    }
    removeRows(remove);
    notice(text, error);
    if (!mounted.current) return; // selecting ended: calling set would start it again
    setProgress(null);
    setLeft(keep.length ? keep.join("\n") : null);
    set(keep); // an empty list ends selecting (and unmounts this)
  }

  const running = progress !== null;
  return (
    <>
      <button type="button" onClick={selectAll} disabled={running}>
        Select all
      </button>
      <button type="button" onClick={onRestore} disabled={running || selected.length === 0}>
        {retry ? "Retry" : "Restore"}
      </button>
      {running && (
        <span className="archive-progress" role="status">
          Restoring {Math.max(progress.n, 1)} of {progress.total}…
        </span>
      )}
    </>
  );
}
