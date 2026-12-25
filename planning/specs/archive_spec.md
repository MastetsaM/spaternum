# Spec — Archive module (phase 1, server block 5, client block 9)

## What and why
One place for everything archived, from every module: the shared Archive page lists it and restores it. Archives live only on the server ([[2026-10-21-sync-rxdb]]). The design was decided in [[2026-10-20-architecture-modular-monolith]] (Shared Archive); this spec pins down the endpoints (block 5) and the client page (block 9, [[tasks]]).

## Behaviour
- The `archive` module **owns no tables**. It calls each module's public `list_archived(conn)` and `restore(conn, id)` — today `notes` and `calendar` (`voice_notes` until 2026-11-22, when recordings moved into notes). A new module joins by adding those two functions and one line in the archive module's list.
- `GET /api/archive?type=<type>` → every archived item, newest first:
  `{module, type, id, title, archived_at, items}` (+ `recorded_at` for a note or recording, used when the title is empty). `type` is `folder`, `note`, `recording`, `event`, `series`, `project`, `client`, `card`, `entry`, `subscription` or `invoice` (`project` added 2026-12-11, [[projects_spec]]; `client` 2026-12-22, [[clients_spec]]; `entry` 2026-12-23, `subscription` and `invoice` 2026-12-25, [[money_spec]]) (`recording` replaced `voice_note` on 2026-11-22, [[notes-recordings_spec]]); without it, everything. An archived folder is one entry with `items` = what was archived with it ([[notes_spec]]).
- `POST /api/archive/{module}/{id}/restore` → restores through that module; `404` if the module is unknown or nothing archived has that id. Restored items reach devices as a normal sync change.
- Both need the token, like every `/api` route.

## Acceptance criteria (done when…)
1. The list contains archived notes, folders and voice notes together, newest first, each tagged with its module and type.
2. `?type=` filters the list.
3. Restore works for a note, a folder (with its contents) and a voice note, and the item leaves the list.
4. Unknown module or id → `404`.
5. Tests pass.

## Results (2026-10-25)
All 5 criteria met; 4 tests in `tests/archive_test.py` pass (37 server tests in total).

## Client page (block 9)
The Archive section (`/archive`; a tool under Tools at `/tools/archive` until 2026-12-23, when Mihail made it its own section, last in the rail and bottom bar; the old address still opens it, filter kept) shows the list above. Online only: it calls the server directly, nothing is kept on the device ([[2026-10-21-sync-rxdb]]).
- **List:** one row per entry, newest first as the server sends it: type, title, archived date-time in local time, **Restore**. A folder adds "N items". An untitled note with recordings shows its first recording's `recorded_at` in local time instead. A recording archived on its own shows as "Recording in <note title>" ([[notes-recordings_spec]]).
- **Filter:** All · Notes · Folders · Recordings · Events · Repeating events · Projects (added 2026-12-11, [[projects_spec]]) · Clients (added 2026-12-22, [[clients_spec]]) · Money entries (`entry`, added 2026-12-23 as "Money", [[money_spec]]) · Subscriptions · Invoices (`subscription` and `invoice`, added 2026-12-25), above the list; picking one calls `?type=` (`event`, `series`; the last two added 2026-10-30 with the calendar, [[calendar_spec]]).
- **Restore:** one tap, no confirmation (nothing is lost — it can be archived again). The row leaves the list; the item comes back to devices through sync. A `404` means it was already restored elsewhere → the row leaves the list with a short note.
- **Offline / errors:** server not reachable → "The archive needs the server" + Retry; other errors show the status. A rejected token opens the settings, as everywhere ([[client-foundation_spec]]).
- **PC and phone:** the same page; filter and list in the main area, no side or tool panel content.

Client criteria:
6. The page lists notes, folders and voice notes with the details above; the filter narrows it.
7. Restore brings the item back on the device(s) and it leaves the list.
8. Offline, the page says it needs the server and recovers with Retry.
9. Vitest tests pass for the display logic (titles, dates, filter labels).

Client results (2026-10-28): built (`src/client/src/archive/`, `screens/ArchiveScreen.tsx`); 9 passes (5 tests in `archive_test.ts`, 13 client tests in total); `pnpm build` passes. 6–8 still to check on the phone and the PC.

Device check (Mihail, 2026-10-28): 6 and 7 pass on the phone and the PC; restoring a note and a voice note brings them back. 8 checked on 2026-10-29: offline, the page spins for a long time, then shows the message and Retry; after reconnecting, Retry brings the list back.

## Out of scope
- Paging (single user; revisit if the list gets long).
- Deleting for good — archive, never delete.
- Searching the archive.

## Related
[[tasks]] · [[notes_spec]] · [[voice-notes_spec]] · [[server-foundation_spec]] · [[client-foundation_spec]] · [[2026-10-20-architecture-modular-monolith]] · [[2026-10-21-sync-rxdb]] · [[calendar_spec]] · [[notes-recordings_spec]]
