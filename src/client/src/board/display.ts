// What the board shows, as plain rules without a screen (03-client_spec.md): grouping by column, the labels on a
// card, overdue dates, the filters, which spec paths exist, and the error lines. The screens in screens/board/ only
// wire these up. Order comes from the server: nothing here reorders cards inside a column.

import { ApiError } from "../api/client";
import { COLUMNS, errorMessage, type Card, type CardChange, type Column, type Feature } from "./board";

/** The cards by column, every column present (empty ones too), each keeping the server's order. */
export function groupByColumn(cards: Card[]): Record<Column, Card[]> {
  const groups = Object.fromEntries(COLUMNS.map((c) => [c.id, [] as Card[]])) as Record<Column, Card[]>;
  for (const card of cards) groups[card.column]?.push(card);
  return groups;
}

/** "3d here · 57d total", from the server's numbers. */
export function durationLabel(card: Pick<Card, "step_days" | "total_days">): string {
  return `${card.step_days}d here · ${card.total_days}d total`;
}

/** Today's calendar date on this device, "YYYY-MM-DD" (local time, not UTC). */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A due date before today is overdue; today isn't. Dates are calendar dates, so the strings compare as they are. */
export function isOverdue(due: string | null | undefined, today: string): boolean {
  return !!due && due < today;
}

export function dueLabel(due: string): string {
  return `Due ${due}`;
}

/**
 * What ticking or unticking Blocked saves. Ticking with a reason being typed saves the reason too; unticking sends
 * only `blocked: false`, which clears the reason on the server (a reason with `false` would be refused, 422).
 */
export function blockedChange(blocked: boolean, draft: string | null): CardChange {
  return blocked && draft !== null ? { blocked, blocked_reason: draft.trim() } : { blocked };
}

/** "Blocked: <reason>", or "Blocked" without one. */
export function blockedLabel(card: Pick<Card, "blocked_reason">): string {
  const reason = card.blocked_reason.trim();
  return reason ? `Blocked: ${reason}` : "Blocked";
}

/** ISO time → "2026-12-23 14:05" in local time (comments). */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---- Filters ----

/** The board's filters. On a project's board `project` stays null (the board is already one project). */
export type BoardFilter = { project: string | null; feature: string | null };
export const NO_FILTER: BoardFilter = { project: null, feature: null };

/** Picking a project clears the feature: features belong to one project. */
export function pickProject(filter: BoardFilter, project: string | null): BoardFilter {
  return project === filter.project ? filter : { project, feature: null };
}

export function pickFeature(filter: BoardFilter, feature: string | null): BoardFilter {
  return { ...filter, feature };
}

/** The cards the filter lets through, in the order given (by id, so a renamed feature stays filtered). */
export function applyFilter(cards: Card[], filter: BoardFilter): Card[] {
  return cards.filter(
    (c) => (!filter.project || c.project_id === filter.project) && (!filter.feature || c.feature_id === filter.feature),
  );
}

/**
 * The feature buttons to show. A project's board: its features. All boards: only the picked project's, and none
 * while no project is picked.
 */
export function filterFeatures(features: Feature[], filter: BoardFilter, allBoards: boolean): Feature[] {
  if (!allBoards) return features;
  return filter.project ? features.filter((f) => f.project_id === filter.project) : [];
}

/** A filter on a project or feature that's gone (archived project) falls back to All. */
export function cleanFilter(filter: BoardFilter, projectIds: string[] | null, features: Feature[] | null): BoardFilter {
  let next = filter;
  if (next.project && projectIds && !projectIds.includes(next.project)) next = { project: null, feature: null };
  if (next.feature && features && !features.some((f) => f.id === next.feature)) next = { ...next, feature: null };
  return next;
}

/**
 * The feature a new card gets: the one the filter shows, if any. On All boards (`picked` = the project chosen in the
 * form) only when the card goes to the filtered project: a feature belongs to one project. `picked` null = a
 * project's board.
 */
export function newCardFeature(filter: BoardFilter, picked: string | null = null): string | null {
  return picked === null || picked === filter.project ? filter.feature : null;
}

/** The feature's name for a card's tag, or null (no feature, or not loaded). */
export function featureName(card: Pick<Card, "feature_id">, features: Feature[]): string | null {
  if (!card.feature_id) return null;
  return features.find((f) => f.id === card.feature_id)?.name ?? null;
}

// ---- Spec links ----

/**
 * How a feature's spec link shows: none (no spec path), ok, missing (greyed, "(file not found)") or unchecked
 * (greyed, "(not checked)"). `files` is the set of file paths in the project's tree, or null when the tree couldn't
 * be read: a path that can't be checked isn't shown as a working link.
 */
export function specState(
  specPath: string | null | undefined,
  files: Set<string> | null,
): "none" | "ok" | "missing" | "unchecked" {
  if (!specPath) return "none";
  if (files === null) return "unchecked";
  return files.has(specPath.replace(/^\.?\//, "")) ? "ok" : "missing";
}

/** The reader's address for a file in a project. */
export function specHref(projectId: string, specPath: string): string {
  return `/projects/${projectId}?file=${encodeURIComponent(specPath.replace(/^\.?\//, ""))}`;
}

// ---- Errors ----

/** What a failed call means for the screen. 401 is handled by the app (it opens Settings). */
export function failure(e: unknown): "offline" | "gone" | "taken" | "invalid" | "other" {
  if (!(e instanceof ApiError)) return "other";
  if (e.status === 0) return "offline";
  if (e.status === 404) return "gone";
  if (e.status === 409) return "taken";
  if (e.status === 422) return "invalid";
  return "other";
}

/**
 * The line next to a field after a failed save: a taken feature name in words, the first message of a validation
 * error (FastAPI sends a list), otherwise the board's usual message.
 */
export function fieldError(e: unknown): string {
  if (failure(e) === "taken") return "A feature with this name already exists.";
  if (e instanceof ApiError && e.status === 422) {
    try {
      const detail = JSON.parse(e.message).detail;
      if (Array.isArray(detail) && typeof detail[0]?.msg === "string") return detail[0].msg;
    } catch {
      // not JSON: fall through
    }
  }
  return errorMessage(e);
}

export const GONE_CARD = "This card is no longer on the board.";
export const GONE_PROJECT = "This project was archived.";
