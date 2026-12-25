// Switchable layers from other workspaces in the calendar (money/12-subscriptions_spec.md): read-only all-day items,
// kept apart from events; they never reach calendar.ts, the drag code or calendar_events. A new layer adds one line to
// LAYERS and one function in its own module that returns LayerItems (subscriptions: renewalItems).

export const LAYERS = [{ id: "subscriptions", label: "Subscriptions" }] as const;
export type LayerId = (typeof LAYERS)[number]["id"];

export type LayerItem = {
  key: string; // unique among the calendar's events too
  layer: LayerId;
  day: string; // "YYYY-MM-DD", the same day in every time zone
  title: string;
  meta: string; // the second line in the day list
  href: string; // where a click goes: the item is managed there
};

/** Which layers are shown, per device (saved with the view in display.ts). */
export type LayerSwitches = Record<LayerId, boolean>;

/** The saved switches; a layer is on unless it was switched off (nothing saved yet, a new layer, a broken value). */
export function parseLayers(saved: unknown): LayerSwitches {
  const values = (typeof saved === "object" && saved !== null ? saved : {}) as Record<string, unknown>;
  return Object.fromEntries(LAYERS.map((l) => [l.id, values[l.id] !== false])) as LayerSwitches;
}

/** What FullCalendar draws for an item: an all-day block that can't be moved or resized. */
export function layerInput(item: LayerItem) {
  return { id: item.key, title: item.title, start: item.day, allDay: true, editable: false, className: "cal-layer" };
}
