// Reading and writing Money's two synced collections in the local database, like calendar/store.ts. Sync to the
// server is RxDB's job (sync/db.ts). No rules here: what to write is decided by the screens' pure helpers.

import { useEffect, useState } from "react";
import type { RxCollection } from "rxdb";
import { serverNow } from "../sync/clock";
import { getDb, type Db, type MoneyCategory, type MoneyEntry } from "../sync/db";

function useCollection<T>(pick: (db: Db) => RxCollection<T>): T[] | null {
  const [rows, setRows] = useState<T[] | null>(null);
  useEffect(() => {
    let sub: { unsubscribe(): void } | undefined;
    let closed = false; // the screen may close before the database is open
    getDb().then((db) => {
      if (closed) return;
      sub = pick(db)
        .find()
        .$.subscribe((docs) => setRows(docs.map((d) => d.toJSON() as T)));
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
