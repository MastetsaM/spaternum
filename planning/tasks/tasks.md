# Tasks — Spaternum

## Before the first commit
- [x] Repo lives on **GitHub, public** (decided 2026-10-20)
- [x] License: **AGPL-3.0** ([[2026-10-20-license-agpl]])
- [x] `git init` in `projects/spaternum`, add `.gitignore` (node_modules, build output, `.env`) and `LICENSE` (AGPL-3.0 text), first commit on `main`
- [x] Create the public GitHub repo and push `main` (github.com/MastetsaM/spaternum)
- Workflow (ongoing): [[2026-10-20-git-workflow]]

## Phase 0 — voice recorder prototype
- [x] Install Tauri Linux prerequisites, Rust, Android target; set Android env vars ([[TECH]])
- [x] Connect phone with USB debugging (main space)
- [x] Document the project: PRD, TECH, decisions, risks, prototype spec
- [x] Scaffold `src/prototypes/voice-recorder` with create-tauri-app (React + TS)
- [x] `pnpm tauri android init`; add `RECORD_AUDIO` to the Android manifest
- [x] Build the single screen: Record / Stop / list / Play / Delete
- [x] Save recordings with `@tauri-apps/plugin-fs` to app storage
- [x] Run on the phone — done with a signed release APK sent to the phone instead of `pnpm tauri android dev`
- [x] Test against the acceptance criteria and edge cases in [[voice-recorder-prototype_spec]]
- [x] Write results in the spec; decide go / fallback with Mihail → **go** ([[2026-10-20-prototype-go-tauri-android]])
- [x] Log every installed package in `wiki/installed.md`; pin exact versions in [[TECH]]

## Before phase 1 (decisions needed)
- [x] ORM (SQLAlchemy + Alembic) vs plain SQL with psycopg → plain SQL ([[2026-10-21-database-access-plain-sql]])
- [x] Notes data model → [[notes_spec]] (folders any depth, first line = title, Markdown, `text[]` tags, pinned, archive, offline)
- [x] Offline for notes too → yes ([[2026-10-20-offline-latest-write-wins]])
- [x] Sync approach → RxDB + pull/push endpoints, confirmed by the spike ([[2026-10-21-sync-rxdb]])
- [x] Cross-module data rules → read via public functions, IDs only, no cross-module foreign keys ([[2026-10-20-architecture-modular-monolith]])
- [x] Write `notes_spec.md`
- [x] **Sync spike** → passed, RxDB confirmed — spec and results: [[sync-spike_spec]] (throwaway, `src/prototypes/sync-spike`): one RxDB collection in the Tauri app + pull/push endpoints in FastAPI + Postgres. Test: offline edit on the phone → back online → reaches the PC. Also check IndexedDB persistence on Android and the RxDB license file.
- [x] Answer the open questions in [[notes_spec]] → all decided; archives live only on the server, one shared Archive page
- [x] Decide where local files live → Android app storage, PC `~/Documents/Spaternum/` ([[2026-10-21-local-files-location]])
- [x] Write `voice-notes_spec.md` → [[voice-notes_spec]], all questions answered; recording on Android only, PC views and listens. Inputs carried in:
  - Audio settings proven in phase 0: Opus/webm, 32 kbps, voice processing off, `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` ([[TECH]] Audio, [[voice-recorder-prototype_spec]])
  - Metadata syncs through RxDB; audio uploads separately ([[2026-10-21-sync-rxdb]])
  - Local audio: Android app storage; deleted only after upload + transcription + Mihail's transcript validation; app shows not-yet-uploaded recordings ([[2026-10-21-local-files-location]])
  - Archives server-only, shared Archive page, `list_archived()` / `restore()` ([[2026-10-20-architecture-modular-monolith]])
  - Use [[notes_spec]] as the model for structure
- [x] Phase 1 task list → below

## Phase 1 — notes + voice notes
Specs: [[notes_spec]], [[voice-notes_spec]]. One branch per block (name in brackets), merged when its tests pass ([[2026-10-20-git-workflow]]).

**Status 2026-10-28 (end of day):**
- Blocks 1–9 are done and merged into `main`. Blocks 7–9 were built in parallel, each by its own agent on its own branch, then combined on `feature/phase1-client`. Mihail checked them on the phone and the PC against the Pi, and the branch was merged.
- Also built during the checks, from Mihail's feedback:
  - an optional note title (server migration 002)
  - folders browsed like a file manager
  - the voice-notes player
  - resizable PC panels down to icons only ([[ui-design_spec]])
  - per-device favorite tools ([[favorites_spec]])
- Results are written in each spec. Code map: `src/CONTEXT.md`.

### Decided before starting (2026-10-21)
- [x] Folders: `src/server/` and `src/client/` (one client codebase for PC and Android)
- [x] Tests: server — pytest against a real Postgres in Docker; client — Vitest for logic, manual checks on the phone and PC for UI
- [x] Server URL + API token: a settings screen on first start, stored on the device, editable later in settings
- [x] Layout: Teams / VS Code style — left rail / bottom bar with the sections (Home, Tools, Clients, Projects; Settings as a gear on Home only, since 2026-10-28), side panel / ☰ drawer with the tools (Notes, Voice notes, Archive) and the open tool's items (e.g. folders), main content, tool panel on the right ([[client-foundation_spec]], corrected 2026-10-26)
- [x] Phone layout: the sections go in the bottom bar, the tools in the ☰ drawer, the tool panel opens from a button
- [x] Pi: deploy as early as possible (right after the server foundation). The Pi is updated **only from `main`, after the change is fully tested on the PC**. Day to day, the server runs on the PC and the phone reaches it over Tailscale (as in the sync spike)

### 1. Server foundation (`feature/server-skeleton`) — spec: [[server-foundation_spec]]
- [x] uv project in `src/server/`, FastAPI app, `GET /health`, one folder per module
- [x] Settings from `.env`: database URL, API token, data folder
- [x] API token check on every route except `/health`
- [x] `ops/docker-compose.yml` with the `db` service (Postgres + pgvector) for development
- [x] Migration runner: numbered `.sql` files per module, applied in order, recorded in a `schema_migrations` table
- [x] Sync helper: builds pull (by `seq`) and push (latest `updated_at` wins) endpoints for a table; `_deleted: true` ↔ `archived_at`; columns marked server-owned are never written by push
- [x] SSE stream fed by Postgres `LISTEN/NOTIFY`, used as RxDB's pull stream
- [x] Plain-text logging to stdout
- [x] Tests: migrations, token check, sync helper (conflict, late offline push, archive)

### 2. First deployment to the Pi (`feature/deploy`) — spec: [[deploy_spec]]
- [x] Server Dockerfile, built on the machine that runs it (no `buildx`, no registry)
- [x] `docker-compose.yml` with `api` + `db`, data folders as bind mounts on the HDD
- [x] `install.sh`, `.env.example`, backup script (`pg_dump` + audio folder) — tested on the PC
- [x] Install on the Pi, reach `/health` over Tailscale from the phone and the PC (2026-10-25; API on port 8001, `tailscale serve --bg 8001`)
- [x] Update steps for the Pi: `update.sh` — pull `main` → rebuild → migrate → restart (only after PC testing)

### 3. Notes server (`feature/notes-server`)
- [x] Migration: `note_folders`, `notes`, `seq` sequence, GIN index on tags (no foreign keys)
- [x] Pull/push for folders and notes through the sync helper
- [x] Archiving a folder archives everything inside with the same `archived_at`
- [x] `list_archived()` and `restore(id)` — a folder restore brings back only what was archived with it
- [x] Reject moving a folder into its own sub-folder
- [x] Tests per the notes spec acceptance criteria (server side)

### 4. Voice notes server (`feature/voice-notes-server`)
- [x] Migration: `voice_notes` (no path column; `uploaded_at` server-owned)
- [x] Pull/push through the sync helper
- [x] `PUT /voice-notes/{id}/audio`: temp file → size check → rename → set `uploaded_at` (new `seq`); repeat upload is a no-op; missing row → 404
- [x] `GET /voice-notes/{id}/audio` for streaming (with seeking)
- [x] `list_archived()` and `restore(id)`
- [x] Tests: upload (size mismatch, repeat, missing row, interrupted), streaming, archive

### 5. Archive module, server (`feature/archive-server`) — spec: [[archive_spec]]
- [x] `GET /archive` (from each module's `list_archived()`, filter by type) and `POST /archive/{module}/{id}/restore`
- [x] Tests

### 6. Client foundation (`feature/client-skeleton`) — spec: [[client-foundation_spec]]
- [x] Scaffold `src/client/` (Tauri 2 + React + TS), Android init, manifest `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS`, plugin-fs
- [x] Client types generated from the server's OpenAPI with `openapi-typescript`
- [x] First-start settings screen: server URL + API token, stored on the device, editable later
- [x] RxDB opened once; replication helper (pull, push, SSE stream); clock offset from the `Date` header; online indicator from the last sync
- [x] App shell: rail / bottom bar (sections) → side panel / ☰ drawer (tools + the open tool's items) → main content → tool panel
- [x] Release APK build and install on the phone (steps in [[TECH]])

### 7. Notes client (`feature/notes-client`)
- [x] Folder tree: create, rename, move, archive
- [x] Note list: first line as title, pinned first, then last edited
- [x] Editor: plain text box; empty-note rules
- [x] Tags, pin, move, archive
- [x] Search: "contains" text + tag filter, offline
- [x] Check every notes acceptance criterion on the phone and the PC (2026-10-28; criterion 6 not checked separately, results in [[notes_spec]])
- [x] Moved from block 6: live sync seen on the PC; offline writes kept and synced back (client-foundation criteria 4–5)

### 8. Voice notes client (`feature/voice-notes-client`)
- [x] Recorder (Android only): settings from phase 0, audio appended to the file every ~5 s, row created at Stop, auto-continue at 1 hour
- [x] Recovery of interrupted recordings on start
- [x] Upload queue: after each recording, on start, when back online; show not-uploaded / error / audio-missing states
- [x] List: title or date-time, tags, duration, size, upload state; tag filter; edit title and tags; archive
- [x] Playback: local file, else stream; disabled with a reason when not possible
- [x] PC: same list, no Record button
- [x] Check every voice notes acceptance criterion on the phone and the PC (2026-10-28; 6 and 7 not checked on the device, results in [[voice-notes_spec]])

### 9. Archive page (`feature/archive-client`)
- [x] Online-only page: everything archived, filter by type, Restore button ([[archive_spec]] client page)
- [x] Check the archive client criteria (6–8) on the phone and the PC (2026-10-28; 8 not checked separately)

### 10. Phase 1 done
- [x] Acceptance criteria checked and results written in each spec. The device checks ran directly against the Pi, which already had every server change from `main`.
- [x] Install the latest APK on the phone and check ★ Favorites (2026-10-28, works on the PC and the phone)
- [x] Pi updated to `main` with `ops/update.sh` (2026-10-28, Mihail). No new migrations.
- [x] Last device checks (2026-10-29): two devices editing the same note, killing the app during an upload, and the Archive page's offline message with Retry. Results are in [[notes_spec]], [[voice-notes_spec]] and [[archive_spec]].

## Next: calendar
Moved ahead of notes with recordings because it's more urgent (Mihail, 2026-10-29). Spec: [[calendar_spec]]. Library choice: [[2026-10-29-calendar-fullcalendar]].
- [x] Answer the open questions in [[calendar_spec]] (2026-10-29)

### C1. Calendar server (`feature/calendar-server`)
- [x] Migration: `calendar_events` with `seq` and the sync trigger (no foreign keys)
- [x] Pull/push through the sync helper (end before start is refused in the app's form, not by the server — same as empty notes)
- [x] Archiving a series archives its exceptions with the same `archived_at`; restore brings back only those
- [x] `list_archived()` and `restore(id)`; one Archive entry per series
- [x] Tests (calendar criteria 7–10, server side)
- [x] Archived rows are locked until restored (Mihail, 2026-10-29)

### C2. Calendar client (`feature/calendar-client`)
- [x] Install `@fullcalendar/react`, `temporal-polyfill`, `rrule-temporal`; log them in `wiki/installed.md`, pin versions in [[TECH]]
- [x] RxDB collection `calendar_events` + replication; regenerate client types
- [x] Occurrence expansion for the dates on screen (rrule-temporal, in the event's time zone, exceptions applied); Vitest incl. the DST case
- [x] Calendar tool in the side panel: year (dots), month, week, day; Today and arrows; 30-minute slots (no switch, 2026-10-30) and last view saved per device; Monday start; 24 h scrolled to 08:00
- [x] Create by click/drag (PC) and long-press (phone), 30 minutes by default; move and resize
- [x] Event form: title, all-day, start, end, repeat, notes; saves on its own; end before start refused
- [x] Only this one / This and following / All, for editing and archiving; Vitest for the three modes
- [x] Archive page shows calendar events
- [x] Device feedback (2026-10-30): show as busy / tentative / free (server column + form + look); start/end as date + 30-minute time list (the PC had no time picker); PC form in the right panel
- [x] Device feedback 2 (2026-10-30): Save / Discard for repeating events, asked at Save instead of at the first keystroke; phone header with Today beside the arrows and a DD MMM YY title
- [x] Device feedback 3 (2026-10-30): phone toolbar on one row; month/year show only Busy; PC day list in the panel for month/year
- [x] Repeat: the weekday buttons didn't show on the phone after picking "Every week". Cause: on an existing series the scope question popped up at that change, and *Only this one* put the repeat back and locked it. Gone with Save/Discard; Mihail checked it on the phone (2026-10-30)
- [x] Check every calendar acceptance criterion on the phone and the PC; write results in [[calendar_spec]] (all pass, 2026-10-30)
- [x] Merge into `main` (2026-10-30)
- [x] Update the Pi from `main` (Mihail, 2026-10-30): calendar syncs between phone and PC through the Pi

## After the calendar (2026-10-30)
- [x] Sync warning: a red line under the header when the server answers but a module's sync fails ([[client-foundation_spec]])
- [x] Archive filters: Events and Repeating events ([[archive_spec]])
- [x] Check both on a device: Pi, phone and PC updated; the Archive filters list only their own type on the phone (Mihail, 2026-11-26). No red sync line in day-to-day use (Mihail, 2026-12-22).
- [x] Calendar: + button for a new event, a tap in an occupied slot opens that event, 0.3 s hold on the phone ([[calendar_spec]], "Decided 2026-11-13"). Checked on the phone and the PC (2026-11-13). The PC app runs from `main` since 2026-11-26 and has the + button (Mihail, from memory).

## Next: notes with recordings — spec: [[notes-recordings_spec]]
Server and client change together: the Pi, the phone and the PC are updated at the same time, or the old app loses its voice notes sync. So both are built on one branch, `feature/notes-recordings`, which reaches `main` only after N3's device check.

### N1. Server
- [x] Migration: "Voice notes" folder (only if voice notes exist), one note per voice note (title, tags, times, `archived_at`), rename `voice_notes` → `note_recordings`, add `note_id`, drop `title` and `tags`
- [x] Move recordings into the notes module: sync pull/push for `note_recordings`, upload and stream endpoints under notes; remove the `voice_notes` module
- [x] Archive: a note's archive cascades to its recordings, restore brings back the same ones; a recording archives on its own; restoring a recording restores its archived note; Archive type `recording` with the note's title
- [x] Tests (criteria 1, 6, 12 server side), including archived voice notes in the migration and a recording arriving before its note

### N2. Client
- [x] RxDB: new `note_recordings` collection; the old `voice_notes` collection is no longer opened (its unsent changes are not carried over, Mihail 2026-11-26); audio files untouched
- [x] Move recorder, upload queue, recovery and player from `voice-notes/` into `notes/`, working on recordings with a `note_id`
- [x] Rules + Vitest: empty note counts recordings, title shown (title → first line → first recording's date-time), held-back recordings, folder tags by name, Pinned list, recording counts as an edit
- [x] Notes list: Record button (Android), mic icon, Pinned section at the top level
- [x] Editor: recordings above the text (oldest first) with player, upload state and Archive; Record inside the note; 1-hour split stays in the note
- [x] Tool panel: settings placeholder, full tree with notes, note details with folder tags
- [x] Search: folder tags in the tag list, in a different style
- [x] Remove the Voice notes tool; `/tools/voice-notes…` goes to Notes; Archive page type and filter "Recordings"
- [x] Update [[voice-notes_spec]], [[notes_spec]], [[archive_spec]], [[PRD]] where they still describe a separate voice notes tool

### N3. Check and release
- [x] Merged into `main` **before** the device check, so it can be tested on the Pi (Mihail, 2026-11-26: the phone and the Pi hold only test data). An exception to [[2026-10-20-git-workflow]]: any fix found in the check goes on a `fix/…` branch
- [x] Pi updated to `90ddf38`, `spaternum-main-90ddf38.apk` installed on the phone, PC app started from `main` (2026-11-26)
- [x] Check every acceptance criterion on the phone and the PC; write results in [[notes-recordings_spec]]. Phone done ("looks and feels good", Mihail 2026-11-26); PC done (Mihail, by 2026-12-22)

## Next: notes order — spec: [[notes-order_spec]]
Server and client change together, like notes with recordings: one branch, `feature/notes-order`; the Pi, the phone and the PC are updated at the same time.
- [x] Server: migration `004_note_edited_at.sql`, `edited_at` required in the note model, restore leaves it alone; tests
- [x] Client: RxDB `notes` v2 with migration; set `edited_at` on create, title/text change and a new recording; sort by it; regenerate client types; Vitest
- [x] Check the acceptance criteria on the phone and the PC; write results in [[notes-order_spec]] ("It's working", Mihail 2026-11-26)

## Next: Projects — spec: [[projects_spec]]
Planned for **parallel work** (Mihail, 2026-12-03): after P0, the tracks touch different folders and only meet through the API agreed in P0, so each can run in its own session and git worktree.
- **Branches:** one integration branch, `feature/projects`. Each track works on `feature/projects-<track>` off it and merges back into `feature/projects` when its own tests pass. `feature/projects` reaches `main` before the device check, as usual ([[2026-10-20-git-workflow]]).
- **Who touches what:** A, B → `src/server/spaternum/projects/`; C → the template folder; D, E → `src/client/src/projects/` (D: grid, E: project page); F → PC-only client code. Shared files (`main.py`, routes list, archive module list, generated client types) change only in P0 or in I.

### P0. Contract (first, alone — unblocks everything)
- [x] API written into [[projects_spec]] (API section), plus the `folder` column and its naming rule (2026-12-11)
- [x] `projects` module wired into `main.py` and the archive module, stub routes with the agreed shapes; client types regenerated (from the app's schema, no running server needed)
- [x] `files/projects/` and `files/templates/project/` need no compose or config change: they sit under `DATA_DIR`, already mounted

### A. Server: projects data (parallel)
- [x] Migration `projects/001_projects.sql`: the table as in the spec, plus `folder` (unique) and a status check
- [x] List (non-archived, last updated first), create row (folder name from the name, accents dropped; empty or taken → 409), change name/description/status
- [x] `list_archived` / `restore` (type `project`), in the archive module's list
- [x] Tests: `tests/projects_test.py`, 14 tests; 85 server tests in total pass (2026-12-11)
- [x] Archive page filter "Projects" and the type label on the client (with D)

### B. Server: project files (parallel)
- [x] Template copied to `files/templates/project/` on start; create copies it, fills `{{PROJECT_NAME}}`, `{{DESCRIPTION}}`, `{{DATE}}`, `git init` (branch `main`, shared group), `receive.denyCurrentBranch=updateInstead`, first commit; a folder already on disk → 409, nothing half-made is left
- [x] Tree endpoint (skips `.git/`), file endpoint (refuses paths outside the project folder and inside `.git/`)
- [x] `git` added to the server image (`Dockerfile`). On the dev PC the image only builds with `docker build --network host` — the default Docker network can't reach the internet there; unknown on the Pi
- [x] SSH setup written in `ops/CONTEXT.md` ([[2026-12-03-project-git-over-ssh]])
- [x] Who owns the repos: the `api` container runs as the `git` user (`API_UID`/`API_GID` in `ops/.env`; root when unset) — Mihail, 2026-12-11
- [x] **Mihail, on the Pi:** the setup in `ops/CONTEXT.md` (git user, key, owner of `files/`, `.env`, `ai/` repo with `shared.md`, `./update.sh`)
- [x] Tests: create, a push from a clone updating the server's files, leftover folder, tree, file types, paths outside refused; 96 server tests pass (2026-12-11)

### C. Template and shared file (parallel, no code)
- [x] Template in `src/server/spaternum/projects/template/`: `CLAUDE.md` with placeholders and the `shared.md` import, `planning/{specs,decisions,risks,tasks}`, a `CONTEXT.md` per folder, `docs/portfolio.md`; no `skills/`, no root `CONTEXT.md` (2026-12-11)
- [x] Vault paths replaced (`ai/installed.md`, `ai/about-me/`), knowledge wiki dropped; identity and shared rules moved out
- [x] `shared.md` written to the local data folder `ops/data/files/ai/` (git-ignored, not in the public repo); copy to the Pi's `files/ai/` with the rest of the `ai/` repo setup
- [x] Make `files/ai/` a git repo on the Pi (with `agents/`, `skills/`) — with B's SSH setup (`agents/`, `skills/` added 2026-12-21)

### D. Client: grid (parallel, against P0's stubs)
- [x] Projects section (`screens/ProjectsScreen.tsx`, `projects/projects.ts`): flat tiles with name, status, client ("No client"), last updated; **New project** inline form → opens the new project; online only with "need the server" + Retry like Archive; the server's reason shown on 409 (e.g. folder taken)
- [x] Vitest for the display rules (status labels, dates, errors); 179 client tests pass (2026-12-11)

### E. Client: project page (parallel)
- [x] Project page `/projects/:id` (`screens/ProjectScreen.tsx`): file tree in the tool panel (folders first, files that don't open shown greyed), status buttons, Archive with an inline confirmation, "← All projects"; the open file is in the address (`?file=`)
- [x] `.md` reader (react-markdown 10.1.0) and `.pdf` reader (pdf.js 6.5.438, pages drawn as wide as the reader) in `screens/ProjectReader.tsx`; logged in `installed.md` and [[TECH]]
- [x] Phone: "Chat runs on the PC" + **Open Claude** (opens `https://claude.ai/code`; whether Android hands that to the Claude app is untested)
- [x] Vitest for the tree, file-type and path rules; 183 client tests pass, `pnpm build` passes (2026-12-11)
- [x] Markdown tables: **remark-gfm 4.0.1** added (Mihail, 2026-12-11)

### F. PC: clone and chat (after B's git access)
- [x] Rust commands in `src-tauri/src/projects.rs`: clone `git@<server host>:projects/<folder>` into `~/Documents/Spaternum/projects/<folder>/` and `git@<host>:ai` into `~/Documents/Spaternum/ai/` when missing; pull when clean; folder and host names checked so they can't point elsewhere; 2 Rust tests
- [x] **Open chat** (PC): an alacritty window running `tmux new-session -A -s spaternum-<folder> claude` in the clone (re-attaches if open)
- [x] Phone: "Chat runs on the PC" + **Open Claude** (done in E)
- [x] Archive on the PC: refused with "push first" if the clone has uncommitted or unpushed changes; otherwise archived and the clone deleted. The grid deletes clones of projects archived elsewhere (e.g. the phone) unless they have unpushed changes, and says which were kept
- [x] 184 client tests pass (2026-12-11)
- [x] Terminal: alacritty (Mihail, 2026-12-11)
- [x] Check that Claude Code follows the `@../../ai/shared.md` import from a project clone (needs the Pi's SSH setup first) — it does (2026-12-21), but the first chat in each project asks two questions in the terminal: trust the folder, then allow the external import. Answer yes to both, or the chat runs without `shared.md`

### I. Integrate and check (last)
- [x] Tracks merged into `feature/projects`; 96 server, 184 client and 2 Rust tests pass, build passes; a live run of the server created a project, listed and read its files, refused a path outside it, archived it (2026-12-11). Compared against [[projects_spec]]: criteria 1–4 and 8–9 met in code; 5–7 (chat, phone, archive on devices) need the Pi's SSH setup and the device check
- [x] Merge into `main` (done 2026-12-11), update the Pi, phone and PC (done 2026-12-22); check every acceptance criterion on the devices; write the results in the spec (Device check section, 2026-12-22)
- [x] Import from a zip (PC, phone) or a folder (PC; a git repo keeps its history), as-is, several at once (one project each) — asked during the device check (Mihail, 2026-12-18). 104 server, 185 client, 3 Rust tests pass; a live run imported spaternum with all 307 commits
- [x] Asked during the device check (Mihail, 2026-12-21/22), each in [[projects_spec]]; built, tested (109 server, 197 client, 8 Rust tests) and checked in WebKit with a stubbed server; on the Pi, PC and phone since 2026-12-22:
  - Every file opens: code and any other text as plain text with line numbers (found by content), pictures, sound and video
  - Phone: one icon per chat running on the PC, opening that chat's own Remote Control session; + asks the PC for a new chat and opens it (Mihail confirmed the links work, 2026-12-21)
  - Editing markdown and text files in a plain text box, on PC and phone; each save is a commit on the server
  - File tabs, on PC and phone; side by side on the PC
  - Chats named after the project in Remote Control ("Spaternum", "Spaternum 2")
  - Clients, minimal, and a project's client picked on its page ([[clients_spec]])
- [x] Check on the devices (2026-12-22, after the warm-up fixes): Clients (make, link, archive, restore), editing (save, and the refusal when the file changed), file tabs and side by side, + from the phone (a project's first chat needs "Trust this folder?" answered on the PC)
- [x] Test drive (done; Mihail works on spaternum from inside the app, 2026-12-22): import spaternum itself on the PC, then work on it from its Projects clone (`~/Documents/Spaternum/projects/spaternum/`), with GitHub kept as a second remote; copy the git-ignored files (`CLAUDE.md`, `ops/.env`, signing keys) by hand

Questions answered 2026-12-03: git over SSH; react-markdown + pdf.js; chat in an external terminal inside tmux, the phone uses Remote Control; unpushed clones are never deleted.

## Session 2026-12-22 — review, ideas, first orchestrated build
Plan agreed with Mihail: close what's open, talk ideas, then build one feature with Claude as orchestrator handing work to subagents. Claude keeps notes while building and turns them into a standard loop (spec → build → test → check against the spec → merge → docs).

### S1. Close the open checks (Mihail on the devices, Claude writes results)
- [x] Projects device check (Mihail, 2026-12-22). Works: Clients make/link/archive/restore, and archiving a client leaves its projects alone (keep that); editing saves; + on the phone starts a chat. Problems → the warm-up fixes below
- [x] Notes with recordings on the PC: already checked by Mihail
- [x] Red sync line: not seen in day-to-day use (Mihail, 2026-12-22)
- [x] Spaternum-from-its-Projects-clone test drive: already in use (Mihail, 2026-12-22)

### S1b. Warm-up fixes (first orchestrated build, after S2; Mihail, 2026-12-22)
Update [[projects_spec]] / [[clients_spec]] in the same commits as the code.
- [x] **Clients on the project page:** an archived client shows its name ("Acme (archived)"), not "Client archived". Only the selector, no "All clients" link; an **Open** button next to it goes to the client, or to its Archive entry if archived
- [x] **Live files (pub/sub):** a save sends "file changed" on the existing `/api/events` stream; open copies not being edited reload at once; one being edited shows "a newer version was saved" with **Load it** / **Keep mine** (overwrite). A push from the PC notifies too, through a git hook on the server. Cancel reloads the file. Cause found: an open file kept the version it was read with, so after any other save every save from it was refused, and Cancel didn't reload
- [x] **File tabs, code-editor style (PC):** each side has its own tab row; a file opens on the side last clicked; each tab has "move to the other side"; closing a side's last tab goes back to one pane
- [x] **Phone chats update live:** the server sends "chats changed" on the event stream when the PC's report changes; the phone's icon row updates without leaving the project, and also refreshes when coming back from the Claude app
- [x] Shared contract first, alone (2026-12-22): every spec change for the four fixes; live events on `/api/events` (`spaternum/live.py`, `src/sync/live.ts`); `GET /api/clients/{id}` finds archived clients, with `archived_at`; `schema.ts` regenerated. 114 server, 205 client tests pass

- [x] Built as four parallel tracks after the contract, merged into `feature/warm-up`, then integrated (2026-12-22): 123 server, 230 client tests, build passes; rendered in WebKit against a scratch server. Compared against [[projects_spec]] and [[clients_spec]]: all met in code; choices the spec left open written into it. Process notes in `docs/orchestration-log.md`
- [x] Merge into `main`, update the Pi, phone and PC; check on the devices. First round failed (2026-12-22): every save refused (a PC screen kept a version from before an edit through hot-swapped updates), unclear bar wording, PC chat tabs not updating; fixed in `fix/live-sync` and `fix/update-full-reload`. Second round: everything works as intended (Mihail, 2026-12-22). Known and accepted: an ended chat's icon stays on the phone a few seconds (up to the PC's 10 s report), Refresh clears it at once

### S2. Ideas
- [x] Went through the Ideas list (2026-12-22); RAG later (Mihail)
- [x] New: three more workspaces beside Home, Clients, Projects and Tools — **Social media**, **Money** and **Personal** (Mihail, 2026-12-22; Personal became **ME** the same day); in Ideas below, each needs a spec
- [x] Order of the next features, confirmed by Mihail (2026-12-22: workspaces and the AI menu now; transcription and RAG later):
  1. Warm-up fixes (S1b)
  2. Agile dashboard ([[agile-dashboard_spec]]) — built overnight 2026-12-22/23 (contract + server, MCP and client tracks; reviewed, security-tested, fixed, live-checked in WebKit and with a real MCP client; 266 server, 358 client tests); pushed 2026-12-23. Device check and setup steps (Claude token, `.mcp.json`) in [[agile-dashboard_spec]] and its `02-mcp` sub-spec
  3. AI menu — spec: [[ai-menu_spec]] (written 2026-12-22). A Claude-desktop-like section built on what Projects already has: the main chat runs in tmux on the PC in the `ai/` clone, shown in an app tab like a project chat (phone through Remote Control), plus the agent and skill files browsed like a project's files (Mihail, 2026-12-22) Built overnight 2026-12-22/23 (contract + server, PC and client tracks; reviewed, security-tested, fixed, live-checked against a local server; 453 server, 381 client, 29 Rust tests); pushed 2026-12-23. Device check steps in `planning/specs/ai-menu/02-pc_spec.md` and `03-client_spec.md`
  4. Select several items — spec: [[select-several_spec]] (written 2026-12-22). Built overnight 2026-12-22/23 (contract + Notes and Archive page tracks, reviewed, security-tested, fixed, live-checked in WebKit against a local server; 312 client, 124 server tests); pushed 2026-12-23. Device check with Mihail: long-press and Back on the phone, hover checkbox on the PC, the UI text listed in the sub-specs
  5. Social media workspace — draft spec: [[social-media_spec]] (2026-12-22; design questions answered the same day); a spike on the three platforms' APIs comes first
  6. Money workspace — spec: [[money_spec]] (2026-12-22; design decided the same day); needs a sample CSV export from CGD, Revolut and N26. **Part 1 built overnight 2026-12-22/23** (books, categories, entries offline, ECB conversion, transfers, budgets, totals per client/project, archive; reviewed, security-tested, fixed, live-checked; 741 server, 571 client tests); pushed 2026-12-23. CSV import still needs the bank samples; invoices, subscriptions, export, investments later **Part 2 built 2026-12-25** (subscriptions, invoices, yearly CSV); device check to do
  7. ME workspace (Personal and ME are one workspace, Mihail 2026-12-22) — draft spec: [[me_spec]] (2026-12-23; holds the LinkedIn page; spec only for now)
  - Later: transcription, RAG
  Housekeeping in between; the real PC install first among them

### S3. Get the first orchestrated feature ready (agile dashboard unless S2 changes it)
- [x] Where cards live (2026-12-22): in Postgres, and Claude reaches them through MCP; the board replaces `tasks.md` ([[2026-12-22-tasks-on-board-via-mcp]]). Claude Code's trust, MCP and import questions answered ahead ([[projects_spec]], Chat)
- [x] Answer the open questions in [[agile-dashboard_spec]] (2026-12-22): feature labels, only Mihail archives, six columns kept, All boards view, live updates, card fields, ordering, durations, comments; `tasks.md` stays as a record with links to it removed when the board goes live
- [x] Check the spec against what exists now (analyst, 2026-12-22)
- [x] Split into tracks: contract, server, MCP, client — `planning/specs/agile-dashboard/` (2026-12-22)
- [x] Start the orchestration notes: `docs/orchestration-log.md` (what was handed to whom, what came back, what went wrong, what had to be redone)

### S4. Build it (Claude orchestrates)
- [x] P0 contract, alone
- [x] Parallel tracks, each
- [x] Integrate: all tests, build, live run, comparison against the spec — see `docs/orchestration/run-2026-12-22.md`
- [ ] Merge into `main`, update the devices, device check with Mihail

### S5. Make it the standard
- [ ] From `docs/orchestration-log.md`: write the development loop as a decision (`planning/decisions/…-development-loop.md`), covering when to split into tracks, the hand-off brief for a subagent, how results are checked, and who updates the docs
- [ ] Make agents and skills in `ai/` only for steps that repeated and worked (e.g. spec checker, docs sync); test each on the next feature before keeping it
- [ ] Link the loop from `CLAUDE.md` rules and [[2026-10-20-git-workflow]]

## Session 2026-12-23 — after the overnight run
Done directly (not orchestrated), each on its own branch, merged and pushed to the Pi and GitHub:
1. [x] `fix/commit-before-response` merged: every route commits before answering; a failed commit answers 503 ([[2026-12-23-commit-before-response]]).
2. [x] Archive is its own section, last in the rail and bottom bar (`/archive`; the old address redirects) — [[archive_spec]].
3. [x] Settings: Claude access from the app (the server keeps the token; the PC hands it to every chat it starts), This device, Server; a gear in the PC rail, first in the phone's ☰ drawer — [[settings_spec]]. Device check passed: a new chat reaches the board.
4. [x] `.mcp.json` for the spaternum project, so its chats reach its board.
5. [ ] Everything still open (device checks, decisions, bugs found overnight, what's left to build, housekeeping) moves to the spaternum board: list in `docs/orchestration/open-items-2026-12-23.md`. From now on new tasks go on the board, not here.

## Later (ideas and loose ends, not scheduled)
### Ideas
- **Transcription (phase 2, [[PRD]]):** talked through with Mihail on 2026-11-26; needs a spec. Ideas so far:
  - faster-whisper as a background worker on the Pi first. Moving to the home server's GPU later is a settings change (`device`, number format) plus a GPU image, not new code.
  - Whisper does the listening (Claude takes no audio); Claude can do the follow-up later (fix words from context, titles, tags, summaries) through the API access below.
  - Languages: only `pt` or `en` allowed, with a starting prompt in European Portuguese spelling. Check whether faster-whisper can detect the language per passage for mixed recordings; otherwise a language choice (Auto / PT / EN). Bigger models (`large-v3`, `-turbo`) on the home server later.
  - The transcript stays separate from the note's text, one block with its recording, collapsed to about 3 lines with "Show all", and a ✎ pencil to fix errors.
  - First step before the spec: time tiny/base/small on a 1-minute test recording (mostly Portuguese, one English sentence) with a throwaway Docker script that Mihail runs on the Pi himself. No SSH for Claude.
  - Already decided elsewhere: a "validate transcript" step before the phone deletes its local audio ([[2026-10-21-local-files-location]]); an untitled note gets its title from the transcript ([[voice-notes_spec]]).
- **Social media workspace (Mihail, 2026-12-22):** draft spec [[social-media_spec]]. Mostly for trying automated posting on several platforms (Instagram, LinkedIn, YouTube first): ideas, drafts, content calendar, stats, publishing through the APIs. Design questions answered 2026-12-22 (optional client/project link, calendar layer); the spike comes next.
- **ME workspace (Mihail, 2026-12-22):** a top-level section for Mihail himself. It's the same as the Personal workspace (Mihail, 2026-12-22), so there's one, for personal things tied to his work, e.g. managing his LinkedIn. Uses the social media workspace's posting and stats for LinkedIn rather than its own. Draft spec [[me_spec]] (2026-12-23). Open: what else goes in (CV, portfolio from the projects' `docs/portfolio.md`, certificates, job or client leads…), goals, habits, learning…), and how it differs from notes and the calendar.
- **Money workspace (Mihail, 2026-12-22):** draft spec [[money_spec]]: business and personal books, entries, per client/project, budgets, subscriptions, invoices tracked (not issued), EUR plus USD. Decided 2026-12-22: form + CSV first (CGD, Revolut, N26), entries offline, investments later.
- **Select several items at once:** specced in [[select-several_spec]] (2026-12-22).
- **AI menu (Mihail, 2026-11-26):** first step specced in [[ai-menu_spec]] (main chats, agents and skills); the rest below is for later steps. Agreed so far:
  - **Format:** agents and skills use Claude Code's format (agent = one markdown file: name, description, instructions, tools, model; skill = folder with `SKILL.md`). Change later if needed.
  - **Where:** a global library on the server, in git like projects ([[projects_spec]], layout in [[2026-11-26-server-file-layout]]); the PC pulls it into Claude Code. Each project picks which agents its chat may use.
  - **Hierarchy:** one **main orchestrator** over everything → one **project orchestrator** per project (the project's chat) → workers. Asking the main one about a project means it asks that project's orchestrator. The main orchestrator is also a **general-purpose chat**, not tied to any project (Mihail, 2026-11-26); like project chats, it runs on the PC and the phone reaches it through Remote Control. It's the first item in the AI menu.
  - **Map:** one map, two layers that can each be switched on/off: **allowed** (who may call whom, from the agent files) and **live** (what's running now, fed by Claude Code hooks reporting to the server). "Allowed" may be dropped later.
  - **Claude Code limits (docs, 2026-11-26):** subagents can start subagents, up to three layers below the main chat (from a summary of the docs — confirm). "May call only these agents" (`tools: Agent(a, b)`) is enforced only for the top agent run with `claude --agent`; inside subagents the list is ignored, so a project orchestrator's limits live in its instructions until our own engine enforces them. <https://code.claude.com/docs/en/sub-agents>
  - **Project orchestrator** = the project's chat, guided by its `CLAUDE.md`, plus the agents picked for that project. No separate agent file (how Mihail already works).
  - **Creating agents and skills:** a form in the app (name, description, instructions, tools, model); asking a chat to write them comes later (it writes the same files).
  - **Phone:** agents and skills can be created and edited there too; skills with scripts only run on the PC.
  - **Picking agents for a project:** a checklist on the project page — the library's agents, ticked for the ones this project's chat may use.
  - **Order:** project orchestrators first; the main orchestrator and how it talks to them come later.
- **RAG (phase 3, [[PRD]]; Mihail, 2026-11-26):** needs a spec. Agreed so far:
  - **Searches:** notes, voice-note transcripts, project files (`.md`, `.pdf`), added one at a time; clients once that module exists. Not calendar (a normal query is better), not code (grep is better), not chat logs (what matters ends up in files and `STATUS.md`). Archived items not searched unless asked.
  - **Index:** in Postgres with pgvector ([[2026-10-20-database-postgres-pgvector]]). Each piece labelled with module, item id, project, client, date and file path, so searches can be filtered ("only spaternum", "voice notes from this month", later "everything for client X"). Re-indexed when the item changes; dropped when archived.
  - **Used by:** the chats first, as a tool; a search box in the app later.
  - **Embeddings run on the Pi** until the rack; if too slow, Mihail rethinks. Time it first.
  - **Private:** an on/off per note or project; private items are never searched by the AI (what RAG finds goes to Anthropic).
- **Deep search = web research (Mihail, 2026-11-26):** an agent searches the web over many steps, reads the sources and writes a report with links. Needs a spec. Agreed so far:
  - **Where the report goes:** Mihail picks each time — a project (`docs/research/<topic>.md`, the default when started from a project chat) or a note.
  - **Two modes:** **normal** (report with links) and **academic** (scholarly sources only — OpenAlex, Semantic Scholar, arXiv, Crossref, and IEEE Xplore through its official API with a free key — each claim cited with its DOI, a `references.bib` for the LaTeX report template, open-access PDFs saved in the project).
  - **Paywalled papers** (e.g. IEEE via the school VPN): the agent lists them with DOIs and links; Mihail downloads them by hand and drops them in the project. No automated downloading through the VPN — licences usually forbid it and it can block the whole school's access (check the school's library rules).
  - **Engine:** Claude Code now (built-in web search, deep-research skill). With the own model later: **SearXNG**, free and self-hosted, combining several engines incl. Google Scholar and arXiv — no key, no account. Unsure how reliable it is day to day (engines can rate-limit it); test on the rack.
  - **Deep search of own data** isn't a separate feature: it comes from RAG used several times per question by a chat (e.g. client prep, decision history, weekly review). The RAG spec must allow that.
- **Main orchestrator ↔ project orchestrator (to decide later, probably the combo):** the problem: a fresh copy of the project orchestrator knows nothing of the project chat and re-reads files; a permanent second chat between the two fills up with irrelevant questions ("context pollution"). Researched 2026-11-26:
  - Hierarchies send **summaries up, not transcripts**; each sub-orchestrator keeps its own state ([guide](https://architecturediagram.ai/blog/multi-agent-orchestration-patterns), [context hierarchy](https://understandingdata.com/posts/sub-agent-context-hierarchy/)).
  - The DACS paper (2026): an orchestrator holding everything dropped from 60% to 21% steering accuracy going from 3 to 10 agents; its fix is one tiny status (≤200 tokens) per agent in the orchestrator, full detail only for the agent being asked ([arXiv 2604.07911](https://arxiv.org/html/2604.07911v1)).
  - Anthropic's long-running agents keep a short **progress file plus git commits** so a fresh session rebuilds the state fast ([Anthropic](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents)).
  - Cognition argues the other side: summaries lose implicit decisions; share full history when it matters ([Cognition](https://cognition.ai/blog/dont-build-multi-agents)).
  - Claude Code can **fork** a session (`--resume <id> --fork-session`, `/fork`, `/branch`); the copy has the full chat, the original stays untouched. Reported bug: the CLI fork copies the last saved state, so the newest turns may be missing — check before relying on it ([sessions docs](https://code.claude.com/docs/en/sessions), [issue](https://claudeissues.com/issue/44684-fork-session-forks-last-flushed-jsonl-not-the-live-in-memory-conversation)).
  - **Likely answer (combo):** each project orchestrator keeps a short `STATUS.md` in git that the main one reads by default; when the question needs the conversation itself, the main one forks the project chat, gets a short answer, and the fork is thrown away. Only answers travel up.
- **Remote keyboard for the PC chat (Mihail, 2026-12-03):** the phone sees the PC's Claude Code terminal and types into it, inside our app. The PC chat already runs in tmux ([[projects_spec]]), so: a bridge in the PC app streams the tmux screen to the server and types what it receives; a websocket relay on the server; a terminal view (xterm.js) on the phone. It's a remote keyboard into the PC: Tailscale + token only, and an on/off switch on the PC. Until then, Claude Code's Remote Control does the same in the Claude app.
- **Own-model agent engine (when the proper server exists, Mihail 2026-11-26):** two ideas for running agents on his own model:
  - **Sleep while waiting:** when an agent calls a tool, save its conversation to the database and free the model; load it again when the tool's result arrives. Lets many agents share one machine. Little gain with Claude, where waiting is already free.
  - **Trim tool results:** clean what a tool returns before the model sees it (strip HTML, keep only needed fields, cut logs to the relevant lines). Saves tokens; matters most with a local model's smaller context.
- **Housekeeping:**
  - the Starlette `httpx` deprecation warning in server tests
  - the client bundle is over 500 kB (Vite warning)
  - Archive page offline: it waits until the request gives up before showing "needs the server". A short time limit would show it sooner.
  - the old `spike-db` container can be removed
  - a real PC install (Arch package depending on `gst-plugins-good`, or an AppImage) instead of `pnpm tauri dev`

### Maybe
Not sure it will be built at all. Look here only when nothing is left in Ideas.
- **Tool groups on the Tools page:** Android-style folders to sort tools by use, **synced across devices**. Dropped for now as too much work (Mihail, 2026-10-28).
- **Claude talking to the server directly (MCP-like):** started for the board only ([[2026-12-22-tasks-on-board-via-mcp]]); widening it to notes and more is still a maybe. Original idea: let Claude read and create notes (and later other items) on Mihail's server, e.g. "make a note about this". Asked for on 2026-10-28; needs a spec first, covering what it may do, the token, and Tailscale-only access ([[2026-10-20-auth-tailscale-api-token]]). From 2026-11-26: Claude's own token, limited by the server to chosen actions (e.g. read and create notes; no archive, no commands), logged, and switchable off. Maybe a "private" tag the token can never read, since what Claude reads goes to Anthropic. This is data access, not machine access: no SSH. If SSH is ever wanted for logs, use a separate user (not in the `docker` group) with a key tied to a few fixed commands.
- **Updates for other users:** only when someone else wants to use the app. Publish builds to GitHub Releases, use the Tauri updater on the PC and Obtainium on Android, sign with one fixed release key (not the debug key), and have the app warn when the server is older than the app (Mihail, 2026-10-29).
- **Drag and drop:** for reordering favorites (arrows for now), and for groups if they come.

## Related
[[PRD]] · [[TECH]] · [[risks]] · [[notes_spec]] · [[voice-notes_spec]] · [[archive_spec]] · [[client-foundation_spec]] · [[ui-design_spec]] · [[favorites_spec]] · [[notes-recordings_spec]] · [[calendar_spec]] · [[2026-10-21-sync-rxdb]] · [[2026-10-20-git-workflow]] · [[notes-order_spec]]
