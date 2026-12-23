// Several Archive page rows selected at once (select-several/02-archive-page_spec.md): the row key and
// the rules for restoring several, as plain functions so they're tested without a server or the UI.
// Nothing here looks at `type`, so a type from a new module (the agile-dashboard "card") is selectable
// and restorable with no change.

import { ApiError } from "../api/client";
import { errorMessage, type ArchivedItem } from "./archive";

/** The selection key of an Archive page row: `<module>:<id>`, so the same id in two modules stays apart. */
export const itemKey = (item: Pick<ArchivedItem, "module" | "id">) => `${item.module}:${item.id}`;

/** What happened to one item. */
export type Outcome =
  | { kind: "restored" } // any 2xx, even with a body that isn't JSON
  | { kind: "already" } // 404: no longer archived (restored elsewhere, or with its parent)
  | { kind: "offline" } // the server wasn't reachable (this item, or not tried after one that wasn't)
  | { kind: "token" } // 401: the app opens Settings
  | { kind: "failed"; reason: string }; // any other error

/** Why the run ended. */
export type Ended = "done" | "offline" | "token" | "stopped";

export type Run = {
  /** Outcome per key, for the items that got one. */
  results: Map<string, Outcome>;
  /** Keys of items never tried (after a 401, or after a stop), in list order. */
  untried: string[];
  ended: Ended;
};

type Item = Pick<ArchivedItem, "module" | "id">;

/**
 * True for the error `call()` throws when the server answered 2xx but the body isn't JSON: it reads
 * the body only after a 2xx, so the item was restored. Any 2xx counts as restored.
 */
export const answeredOkWithoutJson = (e: unknown): boolean => e instanceof SyntaxError;

/**
 * Restores `items` one at a time, in list order, with `restoreOne` (the real one is `restore` from
 * archive.ts: true = restored, false = 404). One call at a time on purpose, not in parallel: hundreds
 * selected must not flood the Pi, the running count stays exact, and a stop or an offline answer
 * takes effect after a single call instead of after a batch already in flight.
 * - status 0: this item and every one not tried yet are `offline`, and the run stops (the next calls
 *   would only wait for their own timeouts);
 * - 401: this item is `token`, the run stops, the rest stay untried;
 * - a 2xx whose body isn't JSON: `restored` (see answeredOkWithoutJson);
 * - any other error: `failed` with its reason, and the run goes on;
 * - `stopped()` true (selecting ended, page left): stop before the next call.
 * `onProgress(n, total)` is called before the n-th call (1-based).
 */
export async function restoreSeveral<T extends Item>(
  items: readonly T[],
  restoreOne: (item: T) => Promise<boolean>,
  onProgress: (n: number, total: number) => void = () => {},
  stopped: () => boolean = () => false,
): Promise<Run> {
  const results = new Map<string, Outcome>();
  const keys = items.map(itemKey);
  const rest = (from: number) => keys.slice(from).filter((k) => !results.has(k));
  for (let i = 0; i < items.length; i++) {
    if (stopped()) return { results, untried: rest(i), ended: "stopped" };
    const key = keys[i];
    if (results.has(key)) continue; // the same item twice: once is enough
    onProgress(i + 1, items.length);
    try {
      results.set(key, (await restoreOne(items[i])) ? { kind: "restored" } : { kind: "already" });
    } catch (e) {
      if (answeredOkWithoutJson(e)) {
        results.set(key, { kind: "restored" });
        continue;
      }
      if (e instanceof ApiError && e.status === 0) {
        for (const k of rest(i)) results.set(k, { kind: "offline" });
        return { results, untried: [], ended: "offline" };
      }
      if (e instanceof ApiError && e.status === 401) {
        results.set(key, { kind: "token" });
        return { results, untried: rest(i + 1), ended: "token" };
      }
      results.set(key, { kind: "failed", reason: errorMessage(e) });
    }
  }
  return { results, untried: [], ended: "done" };
}

/** Rows to take off the list: restored now, or already restored. */
export function toRemove(run: Run): string[] {
  return [...run.results].filter(([, o]) => o.kind === "restored" || o.kind === "already").map(([k]) => k);
}

/**
 * Keys that stay selected so Retry can go on with them: failed, offline, the 401 item, and after a
 * 401 the ones not tried. After a stop the selection has ended, so untried ones are not kept.
 */
export function toKeep(run: Run): string[] {
  const kept = [...run.results].filter(([, o]) => o.kind === "failed" || o.kind === "offline" || o.kind === "token").map(([k]) => k);
  return run.ended === "token" ? [...kept, ...run.untried] : kept;
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The one line shown after a run, and whether it's an error (something is left to do). Failures are
 * grouped by reason, and what's left
 * is said once: "2 couldn't be restored (Server error 500), 1 (Server error 409), 3 need the server — still selected."
 */
export function summary(run: Run): { text: string; error: boolean } {
  let restored = 0;
  let already = 0;
  let offline = 0;
  let token = 0;
  const reasons = new Map<string, number>();
  for (const o of run.results.values()) {
    if (o.kind === "restored") restored++;
    else if (o.kind === "already") already++;
    else if (o.kind === "offline") offline++;
    else if (o.kind === "token") token++;
    else reasons.set(o.reason, (reasons.get(o.reason) ?? 0) + 1);
  }
  const parts = [`Restored ${restored}.`];
  if (already) parts.push(`${n(already, "was", "were")} already restored.`);
  const left = [...reasons].map(([reason, count], i) => (i === 0 ? `${count} couldn't be restored (${reason})` : `${count} (${reason})`));
  if (offline) left.push(`${offline} ${offline === 1 ? "needs" : "need"} the server`);
  // After a stop selecting has ended, so nothing is "still selected"
  if (left.length) parts.push(`${left.join(", ")}${run.ended === "stopped" ? "." : " — still selected."}`);
  if (run.ended === "token") {
    parts.push(`The server rejected the token — ${token + run.untried.length} not restored, still selected. Check Settings.`);
  }
  if (run.ended === "stopped" && run.untried.length) parts.push(`Stopped — ${run.untried.length} not tried.`);
  const error = reasons.size > 0 || offline > 0 || run.ended === "token";
  return { text: parts.join(" "), error };
}
