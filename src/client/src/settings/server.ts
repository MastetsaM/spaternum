// The Settings page's read-only Server section (settings_spec.md).

import type { RateStatus } from "../money/types";

/** One line about the ECB rates Money converts with. */
export function ratesLine(r: RateStatus): string {
  const waiting = r.waiting === 1 ? "1 entry waiting for a rate" : `${r.waiting} entries waiting for a rate`;
  if (r.last_error && !r.latest_day) return `unavailable: ${r.last_error}`;
  const day = r.latest_day ? `up to ${r.latest_day}` : "none fetched yet";
  return r.last_error ? `${day} (last try failed: ${r.last_error}), ${waiting}` : `${day}, ${waiting}`;
}
