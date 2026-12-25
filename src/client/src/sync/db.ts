// The local database (RxDB) and its sync with the server: one collection per synced table,
// pulled by the server's seq, pushed with latest-write-wins, nudged by the live stream.

import { addRxPlugin, createRxDatabase, type RxCollection, type RxDatabase, type RxJsonSchema } from "rxdb";
import { RxDBMigrationSchemaPlugin } from "rxdb/plugins/migration-schema";
import { replicateRxCollection, type RxReplicationState } from "rxdb/plugins/replication";
import { getRxStorageDexie } from "rxdb/plugins/storage-dexie";
import { Subject } from "rxjs";
import { ApiError, call } from "../api/client";
import type { components } from "../api/schema";
import type { CalendarEvent } from "../calendar/calendar";
import type { Settings } from "../api/settings";
import { listen } from "./events";
import { emitLive, parseLive } from "./live";
import { markSynced, markSyncFailed } from "./status";

// Schema changes on the device: each new schema version comes with a migration function
addRxPlugin(RxDBMigrationSchemaPlugin);

type Schemas = components["schemas"];
// RxDB manages _deleted itself (it's our "archived" flag), so it's not part of the schema
export type Folder = Omit<Schemas["Folder"], "_deleted">;
export type Note = Omit<Schemas["Note"], "_deleted">;
export type Recording = Omit<Schemas["Recording"], "_deleted">;
export type MoneyEntry = Omit<Schemas["Entry"], "_deleted">;
export type MoneyCategory = Omit<Schemas["Category"], "_deleted">;
export type MoneySubscription = Omit<Schemas["Subscription"], "_deleted">;

type Collections = {
  note_folders: RxCollection<Folder>;
  notes: RxCollection<Note>;
  note_recordings: RxCollection<Recording>;
  calendar_events: RxCollection<CalendarEvent>;
  money_entries: RxCollection<MoneyEntry>;
  money_categories: RxCollection<MoneyCategory>;
  money_subscriptions: RxCollection<MoneySubscription>;
};
export type Db = RxDatabase<Collections>;

const id = { type: "string", maxLength: 36 } as const;
const text = { type: "string" } as const;
const nullableText = { type: ["string", "null"] } as const;
const tags = { type: "array", items: { type: "string" } } as const;
const synced = { id, created_at: text, updated_at: text };

const folderSchema: RxJsonSchema<Folder> = {
  version: 0,
  primaryKey: "id",
  type: "object",
  properties: { ...synced, parent_id: nullableText, name: text },
  required: ["id", "name", "created_at", "updated_at"],
};

// Version 1 (2026-10-28): optional title. Version 2 (2026-11-26): edited_at, the "last edited"
// sort key, which only content changes set (notes-order_spec.md)
const noteSchema: RxJsonSchema<Note> = {
  version: 2,
  primaryKey: "id",
  type: "object",
  properties: {
    ...synced,
    folder_id: nullableText,
    title: text,
    body: text,
    tags,
    pinned: { type: "boolean" },
    edited_at: text,
  },
  required: ["id", "title", "body", "tags", "pinned", "created_at", "updated_at", "edited_at"],
};
export const noteMigrations = {
  1: (doc: Note) => ({ ...doc, title: "" }),
  2: (doc: Note) => ({ ...doc, edited_at: doc.updated_at }), // keeps today's order
};

// Recordings of a note (notes-recordings_spec.md). Replaced the voice_notes collection on
// 2026-11-22; that one is no longer opened, and its data is left in the browser storage.
const recordingSchema: RxJsonSchema<Recording> = {
  version: 0,
  primaryKey: "id",
  type: "object",
  properties: {
    ...synced,
    note_id: text,
    recorded_at: text,
    duration_ms: { type: "number" },
    size_bytes: { type: "number" },
    mime_type: text,
    uploaded_at: nullableText, // set by the server only
  },
  required: ["id", "note_id", "recorded_at", "duration_ms", "size_bytes", "mime_type", "created_at", "updated_at"],
};

const bool = { type: "boolean" } as const;

// Version 1 (2026-10-30): show as busy / tentative / free
const calendarEventSchema: RxJsonSchema<CalendarEvent> = {
  version: 1,
  primaryKey: "id",
  type: "object",
  properties: {
    ...synced,
    title: text,
    notes: text,
    all_day: bool,
    start_at: text,
    end_at: text,
    time_zone: text,
    rrule: nullableText, // set = a series
    series_id: nullableText, // set = an exception of that series
    original_start: nullableText,
    cancelled: bool,
    show_as: { type: "string", enum: ["busy", "tentative", "free"] },
  },
  required: ["id", "title", "notes", "all_day", "start_at", "end_at", "time_zone", "cancelled", "show_as", "created_at", "updated_at"],
};
const calendarEventMigrations = { 1: (doc: CalendarEvent) => ({ ...doc, show_as: "busy" }) };

// Money (money/00-contract_spec.md): amounts are integer cents > 0, the direction is the kind. The euro value
// (eur_rate as a string, rate_on, eur_cents) is the server's: pulled, pushed back unchanged, ignored by the server.
const book = { type: "string", enum: ["business", "personal"] } as const;
const moneyEntrySchema: RxJsonSchema<MoneyEntry> = {
  version: 0,
  primaryKey: "id",
  type: "object",
  properties: {
    ...synced,
    book,
    kind: { type: "string", enum: ["income", "expense", "transfer"] },
    to_book: nullableText, // transfers only
    occurred_on: text, // "YYYY-MM-DD", no time
    amount_cents: { type: "integer", minimum: 1 },
    currency: text,
    category_id: nullableText,
    note: text,
    client_id: nullableText,
    project_id: nullableText,
    eur_rate: nullableText,
    rate_on: nullableText,
    eur_cents: { type: ["integer", "null"] },
  },
  required: ["id", "book", "kind", "occurred_on", "amount_cents", "currency", "note", "created_at", "updated_at"],
};

// Archived categories stay with hidden: true; they are never removed with _deleted
const moneyCategorySchema: RxJsonSchema<MoneyCategory> = {
  version: 0,
  primaryKey: "id",
  type: "object",
  properties: { ...synced, book, name: text, hidden: bool },
  required: ["id", "book", "name", "hidden", "created_at", "updated_at"],
};

// Recurring costs (money/10-contract2_spec.md): the next renewal is computed from renews_on, never stored
const moneySubscriptionSchema: RxJsonSchema<MoneySubscription> = {
  version: 0,
  primaryKey: "id",
  type: "object",
  properties: {
    ...synced,
    book,
    name: text,
    amount_cents: { type: "integer", minimum: 1 },
    currency: text,
    period_months: { type: "integer", minimum: 1 }, // 1 = monthly, 12 = yearly
    renews_on: text, // "YYYY-MM-DD", one real renewal date
  },
  required: ["id", "book", "name", "amount_cents", "currency", "period_months", "renews_on", "created_at", "updated_at"],
};

// Collection name = server table name; path = where its pull/push endpoints live
const TABLES = {
  note_folders: { schema: folderSchema, path: "/api/notes/note_folders" },
  notes: { schema: noteSchema, path: "/api/notes/notes" },
  note_recordings: { schema: recordingSchema, path: "/api/notes/note_recordings" },
  calendar_events: { schema: calendarEventSchema, path: "/api/calendar/calendar_events" },
  money_entries: { schema: moneyEntrySchema, path: "/api/money/money_entries" },
  money_categories: { schema: moneyCategorySchema, path: "/api/money/money_categories" },
  money_subscriptions: { schema: moneySubscriptionSchema, path: "/api/money/money_subscriptions" },
} as const;
type Table = keyof typeof TABLES;

type Checkpoint = { seq: number };

/**
 * A pull or push, tracked for the sync warning: an error answer from the server marks it failing,
 * the next success clears it. Offline (0) and a rejected token (401) have their own signs.
 */
async function tracked<T>(key: string, request: Promise<T>): Promise<T> {
  try {
    const result = await request;
    markSynced(key);
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.status !== 0 && error.status !== 401) markSyncFailed(key, error.status);
    throw error;
  }
}

// React's StrictMode runs effects twice in development: open the database only once
let opened: Promise<Db> | null = null;
const replications: Partial<Record<Table, RxReplicationState<any, Checkpoint>>> = {};

export function startSync(settings: Settings): Promise<Db> {
  opened ??= open(settings);
  return opened;
}

/** Resolves once the table's local writes have reached the server (never while offline). */
export async function awaitInSync(table: Table): Promise<void> {
  await getDb();
  await replications[table]?.awaitInSync();
}

export function getDb(): Promise<Db> {
  if (!opened) throw new Error("startSync() first");
  return opened;
}

async function open(settings: Settings): Promise<Db> {
  const db = await createRxDatabase<Collections>({ name: "spaternum", storage: getRxStorageDexie() });
  await db.addCollections({
    note_folders: { schema: folderSchema },
    notes: { schema: noteSchema, migrationStrategies: noteMigrations },
    note_recordings: { schema: recordingSchema },
    calendar_events: { schema: calendarEventSchema, migrationStrategies: calendarEventMigrations },
    money_entries: { schema: moneyEntrySchema },
    money_categories: { schema: moneyCategorySchema },
    money_subscriptions: { schema: moneySubscriptionSchema },
  });

  const resync: Record<string, Subject<"RESYNC">> = {};
  for (const [table, { path }] of Object.entries(TABLES)) {
    const pulls = new Subject<"RESYNC">();
    resync[table] = pulls;
    replications[table as Table] = replicateRxCollection<any, Checkpoint>({
      replicationIdentifier: `${table}-${settings.server}`,
      collection: db[table as Table],
      live: true,
      retryTime: 5000,
      pull: {
        handler: (checkpoint, batchSize) =>
          tracked(`${table} pull`, call(settings, `${path}/pull?seq=${checkpoint?.seq ?? 0}&limit=${batchSize}`)),
        stream$: pulls.asObservable(),
      },
      push: {
        // The server answers with its own rows for the documents it didn't take. RxDB's default
        // conflict handler keeps the server's row, so a refused change to an archived calendar
        // row (archived = locked) comes back with _deleted and the row leaves the device
        handler: (rows) =>
          tracked(
            `${table} push`,
            call(settings, `${path}/push`, {
              method: "POST",
              body: JSON.stringify(rows.map((row) => row.newDocumentState)),
            }),
          ),
      },
    });
  }

  listen(settings, {
    onTable: (data) => {
      const event = parseLive(data);
      if (event) emitLive(event);
      else resync[data]?.next("RESYNC");
    },
    onConnect: () => {
      Object.values(resync).forEach((pulls) => pulls.next("RESYNC"));
      emitLive({ type: "reconnect" });
    },
  });
  return db;
}
