# CONTEXT — src

Application code, and the map of what lives where. Read the first comment of each file for its job; this page shows how the files fit together.

**Status (2026-11-26):**
- `server/` runs on the Pi: the foundation, `notes/` (with recordings), `calendar/` and `archive/` ([[server-foundation_spec]], [[notes_spec]], [[notes-recordings_spec]], [[calendar_spec]], [[archive_spec]]).
- `client/`: Notes (with recordings), Calendar, Archive, resizable PC panels and favorite tools ([[client-foundation_spec]], [[ui-design_spec]], [[favorites_spec]]). The PC app runs with `pnpm tauri dev` and needs `gst-plugins-good` for audio ([[TECH]]).
- Notes with recordings ([[notes-recordings_spec]]) is on `feature/notes-recordings` until its device check. Other ideas are in [[tasks]] under "Later".

## Folders
| Path | Contents |
|---|---|
| `server/` | FastAPI app, one folder per module |
| `client/` | Tauri 2 + React app, one codebase for PC and Android |
| `prototypes/` | Throwaway experiments, not reused: `voice-recorder/` ([[voice-recorder-prototype_spec]]), `sync-spike/` ([[sync-spike_spec]]) |

## How data moves
1. **Write:**
   - A screen writes to the local database (RxDB) through a module's store (`notes/store.ts`, `notes/recordings/rows.ts`, `calendar/store.ts`).
   - Every write sets `updated_at` from the server-corrected clock (`sync/clock.ts`).
2. **Push:**
   - `sync/db.ts` replicates each collection to `POST /api/<module>/<table>/push`.
   - The server keeps the newer `updated_at` (`server/spaternum/sync.py`).
   - Archiving is a push with `_deleted: true`; the server sets `archived_at` and keeps the row.
3. **Notify:**
   - A Postgres trigger (`core/migrations/001_sync.sql`) sends the table name on the `sync` channel.
   - `events.py` forwards it over SSE (`/api/events`).
   - `sync/events.ts` hears it and `sync/db.ts` pulls.
4. **Pull:** `GET /api/<module>/<table>/pull?seq=` returns rows changed after the device's last `seq`. Archived rows come back as deletions, so they leave every device.
5. **Audio (recordings only):**
   - The file is uploaded separately with `PUT /api/notes/recordings/{id}/audio` (`notes/audio.py`).
   - The server then sets `uploaded_at`, which syncs back like any change.
   - Any device can stream the file from `GET` on the same path.
6. **Archive page:** it calls `GET /api/archive` and `POST /api/archive/{module}/{id}/restore` directly, online only. A restore bumps `updated_at`, so the row syncs back to every device.

## Server — `server/`
Run, migrate and test commands are at the top of `spaternum/main.py`, `spaternum/migrate.py` and `tests/conftest.py`.

| File | What it does |
|---|---|
| `spaternum/main.py` | Builds the app: routers, `/health`, CORS, the 503 handler for "database down", and Claude's `/mcp` routes (outside `/api`; left out if the MCP package doesn't import) |
| `spaternum/config.py` | Settings from environment variables (`DATABASE_URL`, `API_TOKEN`, `DATA_DIR`, `LOG_LEVEL`, optional `CLAUDE_TOKEN`: Claude access is off when it's empty or equals `API_TOKEN`) |
| `spaternum/db.py` | Postgres connection pool; `Conn` for routes: commits before the response is sent ([[2026-12-23-commit-before-response]]) |
| `spaternum/auth.py` | `require_token`: the Bearer token check on every `/api` route |
| `spaternum/claude.py` | Claude access to the boards ([[settings_spec]]): the token and switch (`CLAUDE_TOKEN` from the environment wins, otherwise `DATA_DIR/claude-access.json`), `current()` that `/mcp` checks on every request, and `/api/claude` |
| `spaternum/logs.py` | Plain-text logs to stdout, one line per request |
| `spaternum/migrate.py` | Applies `<module>/migrations/NNN_*.sql` in order, each once |
| `spaternum/sync.py` | The reusable pull/push helper; one `SyncTable` per synced table, with optional reject and on-archive hooks |
| `spaternum/events.py` | The SSE stream: `LISTEN sync`, keepalive every 25 s |
| `spaternum/live.py` | Live events besides table names on the same stream: `files_event`, `chats_event`, `board_event`, `notify` ([[projects_spec]], Live updates) |
| `spaternum/core/migrations/` | `sync_notify()`, the trigger function every synced table uses |
| `spaternum/notes/` | Tables `note_folders`, `notes` and `note_recordings`. `tables.py`: models, the folder-loop check, archiving a folder or note archives what's inside. `audio.py`: recording upload (size check, 507 when the disk is full) and streaming with Range. `archive.py`: list and restore for the Archive page |
| `spaternum/calendar/` | Table `calendar_events` (one-offs, series and their exceptions). `tables.py`: the model, archiving a series archives its exceptions. `archive.py`: list and restore (a series with its exceptions) |
| `spaternum/projects/` | Table `projects`; each project's files are a git repo under `DATA_DIR/projects/`. `files.py`: template, tree, read, save + commit, import (tree, read and save also by root: `tree_at`, `read_at`, `write_at`, for the AI library at `ai_dir`). `routes.py`: the API, the PC's chat reports (in memory: project chats and the AI library's `main` chats) and their chats events. `ai.py`: `/api/ai`, the AI library ([[ai-menu_spec]]): its files (only with its own `ai/.git`), New agent / New skill, main chats. `library.py`: the name rule, the agent and skill templates, and `create_item` (write and commit one new item), under the one lock every library git write takes. `watcher.py`: a thread that reads every project's `HEAD` every 2 s and sends a files event when it moves |
| `spaternum/clients/` | Table `clients` (minimal). `GET /api/clients/{id}` also finds archived ones, so a project can name them |
| `spaternum/board/` | The agile dashboard ([[agile-dashboard_spec]]): tables `board_features`, `board_cards`, `board_moves` (each card's move history) and `board_comments`; online only. `models.py`: the API shapes. `data.py`: the service layer the routes and the MCP tools both call (rules, order, live events). `durations.py`: step and total days from the move history, pure functions. `routes.py`: `/api/board`. `archive.py`: archived cards for the Archive page. `mcp.py`: Claude's MCP endpoint at `/mcp`, with its own token, scoped to one project by a header |
| `spaternum/money/` | Money ([[money_spec]]): synced tables `money_entries` (integer cents > 0 with a kind; the euro value `eur_rate`/`rate_on`/`eur_cents` is server-owned, `eur_rate` travels as a string), `money_categories` (archived = `hidden`, never `_deleted`) and `money_subscriptions` (the next renewal is computed, never stored); online-only `money_invoices` (same rate trigger as entries; the status follows from `paid_on` and `due_on`); server-only `money_rates` (ECB) and online-only `money_budgets`. `tables.py`: the sync models and push rules. `models.py`: the API shapes. `routes.py`: `/api/money` (budgets, totals, rate status). `invoices.py`: `/invoices` (list, change, paid, income entry, PDF). `yearly.py`: `/totals/invoices` and the year's `/csv` files. (Both are stubs until [[money/11-server2_spec]], which also adds `pdf.py`, the files in `DATA_DIR/invoices/`.) `data.py`: the budget and totals queries. `rates.py`: ECB file parsing and fetching (https only) and the rate filler, run by the router's lifespan (`ECB_RATES_BASE`, empty = never fetch). `archive.py`: archived entries (type `entry`). Migrations: `001_money.sql` the tables, `002_rates.sql` the rate lookup (`money_rate_for`) and the trigger that sets the euro value, `003_min_rate.sql` the smallest rate it uses (0.001), `004_subscriptions_invoices.sql` part 2's two tables |
| `spaternum/archive/` | Owns no tables. `/api/archive` asks each module's `archive.py` |
| `tests/` | pytest against a real Postgres: one `*_test.py` per module, plus `conftest.py` (database and client fixtures). `TEST_DATABASE` names the test database, so parallel runs (worktrees) don't wipe each other's |
| `Dockerfile` | Image built on the machine that runs it (see `ops/`) |

## Client — `client/src/`
Start reading at `main.tsx`, which starts sync and the recording uploads, then `App.tsx` (routes) and `layout/Layout.tsx`.

| Path | What it does |
|---|---|
| `main.tsx` | Starts sync and recording recovery and uploads once for the whole app, then renders `App` |
| `App.tsx` | Routes (hash router). Sends you to Settings until a server and token are saved, or when the token is rejected |
| `App.css` | All styles, plain CSS, one section per screen. The phone layout is under `max-width: 700px` |
| `layout/Layout.tsx` | The frame: rail or bottom bar (the sections: Home, Tools, Clients, Money, Projects, AI, Archive), side panel or ☰ drawer (only the list of tools), main, and the tool panel on the right (the tool's navigation and details). On the phone both sliding panels close when the screen changes |
| `layout/favorites.ts` | This device's favorite tools in `localStorage`, and the rules: reading the saved list, star on/off, moving up/down |
| `layout/widths.ts` | PC panel widths: limits, defaults, and the dragged widths kept in `localStorage` |
| `api/settings.ts` | Server address and token in `localStorage` |
| `api/client.ts` | `call()`: every direct server call. It adds the token, reads the clock offset and marks online/offline |
| `api/schema.ts` | Generated from the server's OpenAPI (`pnpm gen:api`). Never edit by hand |
| `sync/db.ts` | RxDB: the collections `note_folders`, `notes`, `note_recordings`, `calendar_events`, `money_entries`, `money_categories`, `money_subscriptions`, their replication, and `awaitInSync(table)` |
| `sync/events.ts` | Reads the SSE stream with fetch, reconnects, 60 s silence watchdog |
| `sync/live.ts` | Live events from the stream (files, chats, board) and the client-made `reconnect`: `onLive`, `touchesFile`, `touchesChats`, `touchesBoard` |
| `sync/clock.ts` | `serverNow()`: the device clock corrected by the server's `Date` header |
| `sync/status.ts` | Online dot, "token rejected" state, and the modules whose sync the server refuses (the red sync warning under the header); `onStatusChange()` lets code react to coming back online |
| `notes/notes.ts` | Pure rules: the title (its own, the first line, or the first recording's date-time), what the editor saves, order, search, tags and folder tags, the Pinned list, recordings per note, folder tree, allowed moves, hiding what's inside a just-archived folder |
| `notes/several.ts` | Several notes and folders at once: the row keys (`note:<id>`, `folder:<id>`), and the rules for archiving and moving several ([[select-several_spec]]) |
| `notes/store.ts` | Notes, folders and recordings read from RxDB; notes and folders written. The ids of folders archived on this device are kept in `localStorage` |
| `notes/recordings/logic.ts` | Pure rules: file names, recovery, the 1-hour split, upload state, playback source, labels |
| `notes/recordings/files.ts` | The only code that touches audio files: the `voice-notes/` folder in app storage (old name kept) |
| `notes/recordings/recorder.ts` | MediaRecorder with the phase 0 settings, recording into one note. It lives outside React, so recording continues across screens |
| `notes/recordings/uploads.ts` | Recovery on start and the upload queue (after Stop, on start, when back online), plus the state the editor shows |
| `notes/recordings/rows.ts` | Writes to the `note_recordings` collection; creates the note, or marks it edited |
| `notes/recordings/audio.ts` | Reading a file's duration, fetching audio from the server, and the player: one recording at a time, with position kept per recording, seeking and speed |
| `calendar/store.ts` | Calendar events read from RxDB, and the writes `calendar.ts` decides (put rows, archive ids) stored |
| `calendar/display.ts` | Screen rules: the view kept in `localStorage`, days with a dot in the year view, form inputs ↔ stored times, the 30-minute time list, finding an occurrence by its key and again after a save |
| `calendar/layers.ts` | Switchable layers from other workspaces, kept apart from events; subscription renewals are the first (added by [[money/12-subscriptions_spec]]) |
| `archive/archive.ts` | Archive page calls and display rules; the filter can come from the address (`?type=client`) |
| `archive/several.ts` | Several Archive rows at once: `itemKey` (`<module>:<id>`), and restoring several ([[select-several_spec]]) |
| `select/` | Selecting several rows in a list ([[select-several_spec]]): `selection.ts` the pure rules (toggle, Shift range, prune), `useSelection.ts` the hook (state, Ctrl/Shift clicks, long-press, Esc, Back as one pushed history entry), `SelectBar.tsx` the bar ("N selected", actions, ✕) |
| `projects/` | `projects.ts` (calls), `files.ts` (tree, read without cache, save), `liveFile.ts` (what the reader does when its file changed; unsaved edits kept across a remount), `openFiles.ts` (open tabs and the two sides), `chats.ts` (tmux sessions on the PC), `remote.ts` (the PC's chat reports; the phone's chat links), `pc.ts` (clones) |
| `clients/clients.ts` | Client calls; a project's client label, archived ones by name |
| `money/` | Money: `types.ts` (books, kinds, labels, API types), `view.ts` (the screen's address `/money/:view?/:id?` with `?book=&month=`, which list a form belongs to, month arithmetic), `store.ts` (the three RxDB collections: live lists, put, archive, and the error when the local database can't open), `api.ts` (budgets, totals, rate status, invoices, PDF and CSV bytes; online only), `saveFile.ts` (a CSV through the system's save dialog), `entries.ts` (amount parsing and the one `formatEur`, the entries list and sums, the form's rules, text the server can store), `pickers.ts` (the client and project pickers' lists), `reports.ts` (budgets and totals display rules, the client page's box), `categories.ts` (category order, the name check, each change as the row to write). Added by part 2's tracks: `subscriptions.ts` (renewal dates, the form's rules), `invoices.ts` (status, groups, the form's rules) |
| `ai/ai.ts` | The AI page's calls ([[ai-menu_spec]]): `aiSync` (the PC's link step, Tauri `ai_sync`), `createAgent`, `createSkill`; the pure rules `validName`, `syncMessage`, `syncFailed`, `aiErrorMessage` |
| `board/` | The agile dashboard, online only: `board.ts` (types, the six columns, one call per route, error text), `display.ts` (grouping by column, duration and due-date labels, overdue, filters, which spec paths exist), `drag.ts` (drag and long-press rules, the column under a point, the optimistic move and its undo) |
| `screens/` | One screen per route (the board: `BoardTab.tsx`, the project page's Board tab; `AllBoardsScreen.tsx`, All boards in Projects; both built from `screens/board/`: the columns, card tiles, card detail, comments, features and new card; `Md.tsx` the reader's Markdown setup the board shares, `useCardDrag.ts` the pointer handlers for dragging cards); `NotesScreen` (with `NoteRecordings.tsx` for Record and the recordings, `NotesTree.tsx` for the settings placeholder and the full tree), `CalendarScreen` (FullCalendar; the tool panel's day list; the event form, in the tool panel on the PC and its own screen on the phone; the *only this one / following / all* question), `ArchiveScreen`, `FavoritesScreen`, `SettingsScreen` (connection, Claude access, this device, server, local data; its logic in `settings/`: `claude.ts` the access calls and what the PC hands to new chats, `server.ts` the rates line), `ProjectsScreen` (grid), `ProjectScreen` (one project: right panel, `ProjectClient.tsx` picker, `ProjectTabs.tsx` tabs, chats and sides on the PC, `ProjectReader.tsx` reader and editor, `PhoneChat.tsx` the phone's chat row), `ClientsScreen` (list and one client), `AiScreen` (the AI page, `/ai`; reuses the project page's `FileTree`, `ProjectTabs`, `ProjectReader`, `PhoneChat`). `MoneyScreen` (the frame: book switch, month and view links in the tool panel; the views in `screens/money/`: `EntriesView.tsx` the month's entries, `EntryForm.tsx` the quick add/edit form, `BudgetsView.tsx` limits and what's used, `TotalsView.tsx` totals by category/client/project, `CategoriesView.tsx` add, rename, archive and restore categories, `ClientMoney.tsx` the money box on a client's page, `SubscriptionsView.tsx`, `SubscriptionForm.tsx`, `InvoicesView.tsx`, `InvoiceForm.tsx` and `YearSummary.tsx` (invoices and CSV under Totals → This year), stubs until part 2's tracks, `form.tsx` the pieces the three forms share; their fixed props in `screens/money/props.ts`). Selecting several: `NotesSelection.tsx` (the Notes list's bar actions, Archive and Move to) and `ArchiveSelection.tsx` (the Archive page's, Select all and Restore). `Placeholders.tsx` holds Home and Tools |
| `*_test.ts` | Vitest tests next to the code they test (`pnpm test`) |

Other client files:
- `client/src-tauri/` is the Tauri shell. `src/ai.rs`: `ai_sync`, pulling the PC's `ai/` clone and linking its agents and skills into `~/.claude/` (async, off the window's thread; the library's git never waits on a prompt).
- **The AI library's names** ([[ai-menu/00-contract_spec]]): `"ai"` (`AI_ID`) in the API (`/api/ai`), live events and client keys, since project ids are UUIDs; `_ai` (`AI_FOLDER`) on the PC, so its tmux sessions are `spaternum-_ai`, `spaternum-_ai_2`, … (a project folder never has `_`). The project page's pieces work for it given `projectId = "ai"` and `folder = "_ai"`.
- `capabilities/default.json` holds the fs permissions: the plugin default (reading, folders) plus write, rename and size. There's no remove permission, because phase 1 deletes nothing.
- `gen/android/` is the Android project: the manifest with the mic permissions, and `MainActivity.kt` with the system-bar padding.
- APK steps are in [[TECH]].

**Audio file names on the phone** (the file name is the recording's state; details in [[voice-notes_spec]]):

| File name | Meaning |
|---|---|
| `<id>.<recorded_at ms>.<note id>.part` | Recording, or interrupted; recovered on the next start into that note (old files without a note id get a new note) |
| `<id>.webm` | Finished, not uploaded yet |
| `<id>.uploaded.webm` | Uploaded |

## Rules for code here
- Follow the patterns in [[TECH]]:
  - Modules don't reach into each other's internals.
  - Client types are generated from OpenAPI.
  - UI code never calls `fs` directly; it goes through `notes/recordings/files.ts`.
- Rules without I/O go in plain functions with tests. Screens only wire them up.
- Package manager for the client: **pnpm** ([[2026-10-20-package-manager-pnpm]]).
- Every installed package is logged in `wiki/installed.md` and its exact version pinned in [[TECH]].
- Tests: `feature-name_test.*`.

## Related
[[CLAUDE]] · [[TECH]] · [[tasks]] · [[PRD]] · [[agile-dashboard_spec]] · [[ai-menu_spec]] · [[client-foundation_spec]] · [[notes_spec]] · [[notes-recordings_spec]] · [[voice-notes_spec]] · [[archive_spec]] · [[server-foundation_spec]] · [[calendar_spec]] · [[select-several_spec]] · [[settings_spec]]
