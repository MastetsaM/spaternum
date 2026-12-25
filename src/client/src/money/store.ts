// Reading and writing Money's three synced collections in the local database, like calendar/store.ts. Sync to the
// server is RxDB's job (sync/db.ts). No rules here: what to write is decided by the screens' pure helpers.

import { useEffect, useState } from "react";
import type { RxCollection } from "rxdb";
import { logError } from "../errors";
import { serverNow } from "../sync/clock";
import { getDb, type Db, type MoneyCategory, type MoneyEntry, type MoneySubscription } from "../sync/db";

// Why the local database couldn't be opened (shown by MoneyScreen), or null. One value for every screen: the
// database is the same for all of them.
let openError: string | null = null;
const openErrorListeners = new Set<(message: string | null) => void>();

function setOpenError(message: string | null) {
  openError = message;
  openErrorListeners.forEach((listener) => listener(message));
}

/** The message when Money's local database couldn't be opened, else null; the views would stay on "Loading…". */
export function useOpenError(): string | null {
  const [message, setMessage] = useState(openError);
  useEffect(() => {
    openErrorListeners.add(setMessage);
    setMessage(openError);
    return () => {
      openErrorListeners.delete(setMessage);
    };
  }, []);
  return message;
}

function useCollection<T>(pick: (db: Db) => RxCollection<T>): T[] | null {
  const [rows, setRows] = useState<T[] | null>(null);
  useEffect(() => {
    let sub: { unsubscribe(): void } | undefined;
    let closed = false; // the screen may close before the database is open
    Promise.resolve()
      .then(getDb) // getDb throws at once when sync never started: caught here too
      .then((db) => {
        if (closed) return;
        sub = pick(db)
          .find()
          .$.subscribe({
            next: (docs) => setRows(docs.map((d) => d.toJSON() as T)),
            error: (e) => {
              logError("money: reading the local database", e);
              setOpenError(e instanceof Error ? e.message : String(e));
            },
          });
      })
      .catch((e) => {
        logError("money: opening the local database", e);
        if (!closed) setOpenError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      closed = true;
      sub?.unsubscribe();
    };
  }, []);
  return rows;
}

/** Every active entry, kept up to date; null while loading. */
export function useEntries(): MoneyEntry[] | null {
  return useCollection<MoneyEntry>((db) => db.money_entries);
}

/** Every category, hidden (archived) ones too, so entries can still show their name; null while loading. */
export function useCategories(): MoneyCategory[] | null {
  return useCollection<MoneyCategory>((db) => db.money_categories);
}

/** Every active subscription, both books, kept up to date; null while loading. */
export function useSubscriptions(): MoneySubscription[] | null {
  return useCollection<MoneySubscription>((db) => db.money_subscriptions);
}

/** Saves an entry (new or changed) with a new updated_at, so the server takes it. */
export async function putEntry(entry: MoneyEntry): Promise<void> {
  const db = await getDb();
  await db.money_entries.upsert({ ...entry, updated_at: serverNow() });
}

/** Saves a category (new, renamed, hidden or shown again) with a new updated_at. */
export async function putCategory(category: MoneyCategory): Promise<void> {
  const db = await getDb();
  await db.money_categories.upsert({ ...category, updated_at: serverNow() });
}

/** Archives an entry: removed from the device with a new updated_at; the server keeps it for the Archive page. */
export async function archiveEntry(id: string): Promise<void> {
  const db = await getDb();
  const doc = await db.money_entries.findOne(id).exec();
  await doc?.incrementalModify((data) => ({ ...data, updated_at: serverNow(), _deleted: true }));
}

/** Saves a subscription (new or changed) with a new updated_at. */
export async function putSubscription(subscription: MoneySubscription): Promise<void> {
  const db = await getDb();
  await db.money_subscriptions.upsert({ ...subscription, updated_at: serverNow() });
}

/** Archives a subscription, as archiveEntry does. */
export async function archiveSubscription(id: string): Promise<void> {
  const db = await getDb();
  const doc = await db.money_subscriptions.findOne(id).exec();
  await doc?.incrementalModify((data) => ({ ...data, updated_at: serverNow(), _deleted: true }));
}
