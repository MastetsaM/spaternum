// Live events from the server's stream (/api/events), besides table names (projects_spec.md, Live updates).
// A table event's data is a bare table name; a live event's data is a JSON object with a "type".
// "reconnect" is made here, not sent by the server: events may have been missed while the stream was down,
// so whoever shows server state checks it again.

export type LiveEvent =
  | { type: "files"; project: string; paths?: string[]; all?: boolean }
  | { type: "chats"; project: string }
  | { type: "board"; project: string } // a card, comment or feature of this project's board changed
  | { type: "reconnect" };

type Handler = (event: LiveEvent) => void;
const handlers = new Set<Handler>();

/** A live event from an event's data, or null when it is a table name (or not understood). */
export function parseLive(data: string): LiveEvent | null {
  if (!data.startsWith("{")) return null;
  try {
    const event = JSON.parse(data);
    if (event?.type === "files" && typeof event.project === "string") return event;
    if (event?.type === "chats" && typeof event.project === "string") return event;
    if (event?.type === "board" && typeof event.project === "string") return event;
  } catch {
    // not JSON: ignore
  }
  return null;
}

/** Hear every live event until the returned function is called. */
export function onLive(handler: Handler): () => void {
  handlers.add(handler);
  return () => void handlers.delete(handler);
}

/** Pass an event to every listener. */
export function emitLive(event: LiveEvent): void {
  handlers.forEach((h) => h(event));
}

/** Whether a files event (or a reconnect) means this project's file at `path` may have changed. */
export function touchesFile(event: LiveEvent, project: string, path: string): boolean {
  if (event.type === "reconnect") return true;
  return event.type === "files" && event.project === project && (event.all === true || (event.paths ?? []).includes(path));
}

/** Whether the event means this project's chat list may have changed. */
export function touchesChats(event: LiveEvent, project: string): boolean {
  return event.type === "reconnect" || (event.type === "chats" && event.project === project);
}

/** Whether the event means the board shown may have changed: this project's board, or any (null, for All boards). */
export function touchesBoard(event: LiveEvent, project: string | null): boolean {
  if (event.type === "reconnect") return true;
  return event.type === "board" && (project === null || event.project === project);
}
