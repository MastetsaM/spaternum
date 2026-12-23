// The board's data: one call per /api/board route, online only, straight from the server
// (agile-dashboard_spec.md; shapes in planning/specs/agile-dashboard/00-contract_spec.md).
// Screen rules live in display.ts and drag.ts (03-client_spec.md).

import { ApiError, call } from "../api/client";
import type { components } from "../api/schema";
import type { Settings } from "../api/settings";

export type Card = components["schemas"]["Card"];
export type CardDetail = components["schemas"]["CardDetail"];
export type Comment = components["schemas"]["Comment"];
export type Feature = components["schemas"]["Feature"];
export type Column = Card["column"];
export type NewCard = components["schemas"]["NewCard"];
/** Only the fields sent change; due_date and feature_id sent as null clear them (the others can't be null). */
export type CardChange = {
  title?: string;
  description?: string;
  due_date?: string | null;
  feature_id?: string | null;
  blocked?: boolean;
  blocked_reason?: string;
};
/** Only the fields sent change; spec_path null clears it. */
export type FeatureChange = { name?: string; spec_path?: string | null };

/** The six columns, in board order. */
export const COLUMNS: { id: Column; label: string }[] = [
  { id: "backlog", label: "Backlog" },
  { id: "analysis", label: "Analysis" },
  { id: "ready", label: "Ready" },
  { id: "in_progress", label: "In Progress" },
  { id: "review", label: "Review" },
  { id: "done", label: "Done" },
];

/** What to show when a call fails. 401 is handled by the app (it opens the settings). */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError && e.status === 0) return "The board needs the server — it isn't reachable.";
  if (e instanceof ApiError) {
    try {
      const detail = JSON.parse(e.message).detail;
      if (typeof detail === "string") return detail; // e.g. "no such card", "the feature belongs to another project"
    } catch {
      // not JSON: fall through
    }
    return `Server error ${e.status}`;
  }
  return String(e);
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });
const query = (params: Record<string, string | null | undefined>): string => {
  const set = Object.entries(params).filter((p): p is [string, string] => !!p[1]);
  return set.length ? `?${new URLSearchParams(set)}` : "";
};

/** One project's cards on the board, in board order; `feature` filters by one feature. */
export function listCards(settings: Settings, projectId: string, feature?: string | null): Promise<Card[]> {
  return call(settings, `/api/board/projects/${projectId}/cards${query({ feature })}`);
}

/** All boards: the cards of every active project; both filters optional. */
export function listAllCards(settings: Settings, filters: { project?: string | null; feature?: string | null } = {}): Promise<Card[]> {
  return call(settings, `/api/board/cards${query(filters)}`);
}

/** One card with its comments, oldest first. */
export function getCard(settings: Settings, id: string): Promise<CardDetail> {
  return call(settings, `/api/board/cards/${id}`);
}

export function createCard(settings: Settings, projectId: string, card: NewCard): Promise<Card> {
  return call(settings, `/api/board/projects/${projectId}/cards`, { method: "POST", ...json(card) });
}

export function changeCard(settings: Settings, id: string, fields: CardChange): Promise<Card> {
  return call(settings, `/api/board/cards/${id}`, { method: "PATCH", ...json(fields) });
}

export function moveCard(settings: Settings, id: string, column: Column): Promise<Card> {
  return call(settings, `/api/board/cards/${id}/move`, { method: "POST", ...json({ column }) });
}

/** Takes it off the board; it's restored from the Archive page. */
export function archiveCard(settings: Settings, id: string): Promise<unknown> {
  return call(settings, `/api/board/cards/${id}/archive`, { method: "POST" });
}

export function addComment(settings: Settings, cardId: string, body: string): Promise<Comment> {
  return call(settings, `/api/board/cards/${cardId}/comments`, { method: "POST", ...json({ body }) });
}

export function editComment(settings: Settings, id: string, body: string): Promise<Comment> {
  return call(settings, `/api/board/comments/${id}`, { method: "PATCH", ...json({ body }) });
}

/** The project's features, by name. */
export function listFeatures(settings: Settings, projectId: string): Promise<Feature[]> {
  return call(settings, `/api/board/projects/${projectId}/features`);
}

export function createFeature(settings: Settings, projectId: string, name: string, specPath: string | null = null): Promise<Feature> {
  return call(settings, `/api/board/projects/${projectId}/features`, { method: "POST", ...json({ name, spec_path: specPath }) });
}

export function changeFeature(settings: Settings, id: string, fields: FeatureChange): Promise<Feature> {
  return call(settings, `/api/board/features/${id}`, { method: "PATCH", ...json(fields) });
}
