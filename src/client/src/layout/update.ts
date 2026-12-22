// PC: "Update available" when the app's own checkout is behind GitHub (src-tauri/src/update.rs).
// Checked when the app starts and every 30 minutes; the Update button pulls, then reloads the whole page. Not on the phone, which gets a new APK instead.

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import { RECORDS_HERE } from "../notes/recordings/uploads";

const ON_PC = !RECORDS_HERE;
const EVERY = 30 * 60 * 1000;

export type Update = { behind: number; busy: boolean; error: string | null };

let update: Update = { behind: 0, busy: false, error: null };
const listeners = new Set<() => void>();
let started = false;

function set(next: Partial<Update>) {
  update = { ...update, ...next };
  listeners.forEach((listener) => listener());
}

async function check() {
  if (update.busy) return;
  try {
    set({ behind: await invoke<number>("app_update_check") });
  } catch {
    // no git, or not the dev build: nothing to offer
  }
}

export async function runUpdate() {
  set({ busy: true, error: null });
  try {
    await invoke("app_update");
    set({ behind: 0, busy: false });
    // A full reload, not the dev server's hot swap: a hot swap keeps each screen's state, so a file read before the
    // update kept its old version through it, and every save was refused (2026-12-22). Give Vite a moment to see
    // the pulled files first.
    setTimeout(() => location.reload(), 2000);
  } catch (e) {
    set({ busy: false, error: String(e) });
  }
}

/** "1 new change" / "3 new changes". */
export function updateLabel(behind: number): string {
  return `Update available: ${behind} new change${behind === 1 ? "" : "s"}`;
}

export function useUpdate(): Update {
  useEffect(() => {
    if (!ON_PC || started) return;
    started = true;
    check();
    setInterval(check, EVERY);
  }, []);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => update,
  );
}
