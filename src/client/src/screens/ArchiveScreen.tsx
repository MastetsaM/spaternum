// The shared Archive page: everything archived, from every module, with a type filter and Restore.
// The filter is in the address (`#/tools/archive?type=client`), so other pages can link to it filtered.
// Online only — it calls the server each time; restored items come back to devices through sync.
// Several rows can be selected and restored at once (select-several_spec.md): the selection piece is
// in select/, the bar's actions in ArchiveSelection.tsx.

import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { loadSettings } from "../api/settings";
import {
  errorMessage,
  FILTERS,
  filterFromAddress,
  formatDateTime,
  itemKind,
  itemTitle,
  listArchived,
  restore,
  type ArchivedItem,
} from "../archive/archive";
import { answeredOkWithoutJson, itemKey } from "../archive/several";
import { Layout } from "../layout/Layout";
import { SelectBar } from "../select/SelectBar";
import { useSelection } from "../select/useSelection";
import { ArchiveSelectionActions } from "./ArchiveSelection";

export function ArchiveScreen() {
  const settings = loadSettings()!; // the app only opens this screen once settings are saved
  const [search, setSearch] = useSearchParams();
  const type = filterFromAddress(search.get("type")); // the filter lives in the address, so a link can open it filtered
  const setType = (t: string) => setSearch(t ? { type: t } : {}, { replace: true });
  const [items, setItems] = useState<ArchivedItem[] | null>(null); // null = loading or failed
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // itemKey of the row being restored
  const [attempt, setAttempt] = useState(0); // Retry bumps it to load again
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null); // from restoring several
  const selection = useSelection(items?.map(itemKey) ?? []);
  const selectedItems = items?.filter((item) => selection.isSelected(itemKey(item))) ?? [];
  const removeRows = (keys: string[]) => {
    const gone = new Set(keys);
    setItems((list) => list?.filter((item) => !gone.has(itemKey(item))) ?? null);
  };

  useEffect(() => {
    let current = true; // ignore an answer that arrives after the filter changed
    setItems(null);
    setError("");
    listArchived(settings, type).then(
      (list) => current && setItems(list),
      (e) => current && setError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [type, attempt]);

  async function onRestore(item: ArchivedItem) {
    setBusy(itemKey(item));
    setNote("");
    setNotice(null);
    setError("");
    try {
      const restored = await restore(settings, item).catch((e) => {
        if (answeredOkWithoutJson(e)) return true; // a 2xx is a restore, whatever the body
        throw e;
      });
      removeRows([itemKey(item)]); // by module and id: the same id in two modules stays
      setNote(restored ? `Restored "${itemTitle(item)}".` : `"${itemTitle(item)}" was already restored.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Layout title="Archive">
      {/* While selecting, the bar takes the filter row's place, so the filter can't change under the selection */}
      {selection.selecting ? (
        <SelectBar count={selection.count} onClose={selection.end}>
          <ArchiveSelectionActions
            settings={settings}
            selected={selectedItems}
            selectAll={selection.selectAll}
            set={selection.set}
            removeRows={removeRows}
            notice={(text, error = false) => setNotice(text ? { text, error } : null)}
            end={selection.end}
          />
        </SelectBar>
      ) : (
        <div className="archive-filters">
          {FILTERS.map((f) => (
            <button key={f.type} className={f.type === type ? "on" : ""} onClick={() => setType(f.type)}>
              {f.label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p className="error">
          {error} <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </p>
      )}
      {note && <p className="muted">{note}</p>}
      {notice && <p className={notice.error ? "error" : "muted"}>{notice.text}</p>}
      {items === null && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && <p className="muted">Nothing archived.</p>}

      {items && items.length > 0 && (
        <ul className="archive-list">
          {items.map((item) => (
            <li key={`${item.module}/${item.id}`} {...selection.rowProps(itemKey(item))}>
              <input {...selection.checkboxProps(itemKey(item), itemTitle(item))} />
              <div>
                <div className="archive-title">{itemTitle(item)}</div>
                <div className="muted">
                  {itemKind(item)} · archived {formatDateTime(item.archived_at)}
                </div>
              </div>
              {/* Hidden while selecting, so a single restore and a run of several can't overlap */}
              {!selection.selecting && (
                <button disabled={busy !== null} onClick={() => onRestore(item)}>
                  {busy === itemKey(item) ? "Restoring…" : "Restore"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Layout>
  );
}
