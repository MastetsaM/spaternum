# TECH — Spaternum

Technical reference. The *why* behind each choice lives in [[PRD]] and the decision records under `planning/decisions/`; this file is the how.

## Architecture overview

```
 PC (Tauri: React + Monaco)        Android (Tauri: same React UI)
            \                              /
             \—— Tailscale, HTTPS + API token ——/
                              |
              Server (Docker, Pi 4 now → home server later)
              ├─ FastAPI app — one module per feature
              │    notes/ (with recordings)  calendar/  archive/  projects/  clients/  (later: ai/, …)
              ├─ Postgres + pgvector — structured data, embeddings
              └─ /data on HDD — audio (Opus), invoices/ (PDFs), project git repos, AI library ([[2026-11-26-server-file-layout]])
```

- **Modules:** each server module owns its folder, its tables (prefixed or in its own schema) and its routes under `/api/<module>/…`. Modules don't import each other's internals; if one needs another's data, it goes through that module's public functions. Cross-module references are IDs only, with no foreign keys between modules ([[2026-10-20-architecture-modular-monolith]]).
- **Clients** hold no business logic. Online-only modules call the API directly. Offline modules keep a local copy + outbox (see below).
- **Archive module** (no tables of its own): `GET /archive` collects from each module's public `list_archived()`, `POST /archive/{module}/{id}/restore` calls its `restore(id)`. One shared Archive page in the client, online only ([[2026-10-20-architecture-modular-monolith]]).
- **Project files:** one git repo per project on the server, checked out as plain files (`receive.denyCurrentBranch=updateInstead`); the PC clones it ([[2026-11-26-project-files-on-server]]). On the PC every file operation goes through one interface — `list / read / write / watch` — never direct `fs` calls from UI code.

## Key implementation patterns
Where each piece lives in the code: `src/CONTEXT.md`.

### Offline (only for modules that need it — voice notes and notes)
- Every record has `id` (UUID, generated on the client so it exists before upload), `created_at`, `updated_at`, `archived_at` (archive, never delete — archived rows tell other devices a record is gone).
- Client: **RxDB** collection per module, free IndexedDB (Dexie) storage, HTTP replication. Writes go to the local DB first; RxDB queues and retries them.
- Server: per synced table, `GET` **pull** (changes after a checkpoint `seq`, ordered, limited — `seq` is assigned by the server from a sequence on every write; never pull by the client's `updated_at`, which would miss late pushes of old offline edits) and `POST` **push** (latest-write-wins upsert: `ON CONFLICT (id) DO UPDATE … WHERE excluded.updated_at > t.updated_at`). One reusable helper; SQL stays in each module.
- Schema change = SQL migration on the server **and** a bumped RxDB schema version with a migration function on the client.
- Conflicts: **latest `updated_at` wins**. Single user, so acceptable.
- Server push: SSE endpoint fed by Postgres `LISTEN/NOTIFY` → RxDB pull stream; the `seq` pull catches up after offline periods. The same stream carries live events as JSON (a project's files changed, its chats changed), sent by a server thread watching each project's git `HEAD` and by the PC's chat reports ([[projects_spec]], Live updates).
- Clock drift: correct `updated_at` with the offset from the server's `Date` header.
- **Timestamps the server takes** (`sync.py`): `created_at` and `updated_at` from 2000-01-01 UTC to the server's now + 1 day. Outside that, the server stores its own now in their place and sends the stored row back in the push answer, so the device takes it. Why: a timestamp past year 9999 or before year 1 in UTC is stored by Postgres but can't be read back by Python, so every later pull of the table would fail. A far-future `updated_at` would also win every conflict forever. Devices stamp with the server-corrected clock (`sync/clock.ts`), so a day of slack is plenty. Nothing is refused with an error: a 4xx would make RxDB retry the same document forever and stall the device's queue. A locked document gets the server's row back (the table's `reject` hook); a field the server can't take is corrected and sent back (`correct` hook).
- Online/offline indicator comes from the last sync's result — `navigator.onLine` stays true in airplane mode on Android.
- Open the RxDB database once (React StrictMode runs effects twice in development).
- **Archives stay on the server:** archiving = RxDB remove (`_deleted: true` on push → server sets `archived_at`, keeps the row); pull sends archived rows as `_deleted: true`; RxDB cleanup plugin clears deletion markers. Restore only on the server.
- Proven in the sync spike — see [[sync-spike_spec]] and [[2026-10-21-sync-rxdb]].

### Audio
- Recorded with the browser `MediaRecorder` API, Opus codec (`audio/webm;codecs=opus` — confirmed on the phone; `audio/ogg;codecs=opus` as fallback).
- Settings proven in phase 0 ([[voice-recorder-prototype_spec]]): `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })` and `audioBitsPerSecond: 32000` → clear speech at ~200–250 KB/min. The webview defaults sound muffled and use ~125 kbps.
- Android manifest needs **both** `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` — Tauri's `RustWebChromeClient` requests both, and fails with `NotAllowedError` if either is missing.
- Android shared storage (`/storage/emulated/0/Documents/…`) can't be written by path (`os error 13`).
- Recording on Android only; the PC streams from the server ([[voice-notes_spec]]). Local audio: Android app storage. Deleted from the device only after upload + transcription + Mihail's validation of the transcript; then played by streaming from the server ([[2026-10-21-local-files-location]]).
- Server stores the file on the HDD at `/data/audio/<uuid>.webm`; the path is derived from the id, not stored. The DB row keeps id, timestamps, duration, size, upload time, and later transcript ([[voice-notes_spec]]).

### Database access in routes
- A route takes `conn: Conn` (`spaternum/db.py`): one pooled connection, committed **when the route returns, before the response is sent**, rolled back if it raises. A failed commit becomes an error response (503 "database unavailable" when Postgres is gone). Never `Depends(get_conn)` — FastAPI's default runs the commit after the response; a test fails if it appears ([[2026-12-23-commit-before-response]]).
- A streaming response that needs the database while it streams opens its own connection (as `/api/events` does).

### API contract
- FastAPI publishes an OpenAPI schema at `/openapi.json`.
- Client types are generated from it with `openapi-typescript` — never hand-written. Every JSON route declares its response shape (sync pull/push declare theirs for the schema only, so timestamps keep the `toISOString()` format); a test fails if one is missing.
- Auth: header `Authorization: Bearer <token>`; token is generated by `install.sh` and stored in the server's `.env`.

### Deployment
- One `ops/docker-compose.yml`: `api` (FastAPI) + `db` (Postgres + pgvector). Both bound to `127.0.0.1`; other devices reach the API through `tailscale serve` (HTTPS).
- The image is **built on the machine that runs it** — no registry, no `buildx` ([[2026-10-20-deployment-docker-compose]]).
- Data folders are bind mounts under `DATA_ROOT` (Pi: `/mnt/hdd/spaternum`); Docker won't create them, so a missing HDD stops the containers instead of filling the SD card. Containers are disposable.
- `ops/install.sh` (once per machine), `ops/update.sh` (pull `main` → build → migrate → restart), `ops/backup.sh` (`pg_dump` + `files/`, last 7) — [[deploy_spec]].
- Logs: Docker `json-file`, 10 MB × 5 per container.
- **Release flow:** the server runs on the PC during development (phone reaches it over Tailscale). The Pi runs `main` only, and is updated only after a change is fully tested on the PC: pull → rebuild → migrate → restart.

## Packages

Latest versions as of 2026-10-20. **Pinned for real when installed** — the exact installed version replaces these and is logged in `wiki/installed.md`.

### Phase 0 — prototype (decided)
| Package | Version | Purpose |
|---|---|---|
| create-tauri-app | 4.7.5 (installed) | Scaffolds the app (run once via `pnpm dlx`, not a dependency) |
| @tauri-apps/cli | 2.12.3 (installed) | Build/dev commands, Android init |
| @tauri-apps/api | 2.12.4 (installed) | JS ↔ Rust bridge |
| @tauri-apps/plugin-opener | 2.7.2 (installed) | Opens links/files with the system app; added by the template, not used by the prototype |
| @tauri-apps/plugin-fs (+ Rust crate tauri-plugin-fs) | 2.7.1 (installed) | Save recordings to app storage |
| @tauri-apps/plugin-dialog (+ Rust crate tauri-plugin-dialog) | 2.8.4 (installed) | Folder picker for Projects → Import folder (PC); approved by Mihail, 2026-12-18 |
| react, react-dom | 19.3.1 (installed) | UI |
| @types/react, @types/react-dom | 19.3.0 (installed) | React types |
| vite | 8.3.4 (installed) | Dev server / bundler |
| @vitejs/plugin-react | 6.1.2 (installed) | React support for Vite |
| typescript | 6.0.3 (installed) | Types — the template pins `~6.0.3`; 7.0.2 is the latest |

The template may pin slightly different versions; whatever it installs is what gets recorded. Exact versions live in the prototype's `pnpm-lock.yaml`.

### Phase 1 — server and real clients (installed ones marked; the rest proposed)\
| Package | Version | Purpose |
|---|---|---|
| uv | 0.13.4 (installed) | Python package/venv manager |
| fastapi | 0.150.0 (installed) | API framework |
| uvicorn | 0.54.0 (installed) | ASGI server |
| psycopg[binary] | 3.3.6 (installed) | Postgres driver |
| psycopg-pool | 3.3.3 (installed) | Connection pool ([[server-foundation_spec]]) |
| pytest, httpx | 9.1.1, 0.28.1 (installed, dev only) | Server tests; httpx is needed by FastAPI's test client |
| mcp | 2.4.0 (installed) | The official Python MCP SDK: the board's `/mcp` endpoint for Claude ([[agile-dashboard_spec]], [[02-mcp_spec]]). MIT. v2 renamed `FastMCP` to `mcp.server.mcpserver.MCPServer`, so v1 examples don't work as written. Added only new packages to `uv.lock` (e.g. `sse-starlette`, `httpx2`, `pyjwt`, `jsonschema`); nothing already locked moved |
| pgvector (Python) | 0.5.1 | Vector type support |
| Docker image `pgvector/pgvector` | 0.8.7-pg18 (in use) | Postgres 18 + pgvector |
| openapi-typescript | 7.13.0 | Generate client types |
| monaco-editor / @monaco-editor/react | 0.57.0 / 4.7.0 | Code editor module (later phase) |
| react-markdown | 10.1.0 (installed) | Renders `.md` files in the project reader ([[projects_spec]]). MIT |
| remark-gfm | 4.0.1 (installed) | Tables, task lists and strikethrough in the markdown reader. MIT |
| pdfjs-dist | 6.5.438 (installed) | Draws `.pdf` files in the project reader; Android's webview can't show PDFs by itself. Apache 2.0 |
| faster-whisper | 1.2.1 | Transcription (phase 2) |
| @fullcalendar/react | 7.1.3 (installed) | Calendar views: year, month, week, day ([[2026-10-29-calendar-fullcalendar]]). Brings `@fullcalendar/core` and `@full-ui/headless-calendar`; needs `temporal-polyfill` (1.0.6 installed, also used by rrule-temporal code) |
| rrule-temporal | 2.2.8 (installed) | Expands repeating calendar events (RFC 5545 `RRULE`) on the device |
| rxdb (+ Dexie storage), rxjs | 17.6.0, 7.8.2 (installed in the spike) | Client local DB + replication for offline modules ([[2026-10-21-sync-rxdb]]). Apache 2.0 per its LICENSE.txt; Dexie storage and the CRDT plugin are in the free package |

Database access: plain SQL with psycopg, numbered `.sql` migrations applied by our own script, no ORM — see [[2026-10-21-database-access-plain-sql]].

## Dev setup

Already done on Mihail's PC (Arch Linux, 2026-10-20) — logged in `wiki/installed.md`:

```bash
# Tauri Linux prerequisites
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool
# Audio playback in the PC app (voice notes); added 2026-10-28. A PC install of the app must depend on it
sudo pacman -S --needed gst-plugins-good
# Rust + Android target
sudo pacman -S --needed rustup
rustup default stable
rustup target add aarch64-linux-android
```

`~/.bashrc`:
```bash
# Android / Tauri
export JAVA_HOME=/opt/android-studio/jbr          # JDK 21 — system JDK 27 is too new for Tauri's Gradle
export ANDROID_HOME="$HOME/Android/Sdk"
export NDK_HOME="$ANDROID_HOME/ndk/$(ls -1 "$ANDROID_HOME/ndk" | sort -V | tail -1)"
export PATH="$PATH:$ANDROID_HOME/platform-tools"
```

Check:
```bash
rustc --version && rustup target list --installed
"$JAVA_HOME/bin/java" -version
adb devices        # phone must show as "device"
```

### Phone (Xiaomi 14T, HyperOS 3, Android 16)
- USB debugging + "Install via USB" are on in the **main space** — Second Space can't enable debugging.
- Dev builds install to the main space. Stable builds go to **Second Space** (work profile): `adb shell pm list users` → `adb install --user <id> app.apk`, or copy the `.apk` and install from inside Second Space.

### Phase 0 commands (used)
```bash
cd projects/spaternum/src/prototypes
pnpm dlx create-tauri-app@4.7.5 voice-recorder --template react-ts --manager pnpm \
  --identifier com.mastetsam.voicerecorder --tauri-version 2 --yes
cd voice-recorder && pnpm install
pnpm tauri android init --ci           # also installs the other 3 Android Rust targets
pnpm tauri add fs                      # JS package + Rust crate + capability
```
`src-tauri/gen/android/` is tracked in git (it holds the manifest); its own `.gitignore` skips build output.

### Build an APK and send it to the phone
Used when Mihail tests from his phone over Remote Control (no USB). A debug APK is ~134 MB, too big to send (30 MiB limit); a release APK is ~6.5 MB. Sign it with the Android debug key — fine for personal testing, not for publishing.
Run `ops/build-apk.sh`: it builds for `aarch64`, aligns and signs the APK, checks the signature, and prints the path of `spaternum-<branch>-<commit>.apk` (`-dirty` if there are uncommitted changes). Claude sends it with the local `send-apk` skill (`.claude/skills/`, not in git).
Same key every time, so a new APK installs over the old one.

## What not to use, and why
- **Microservices** — one feature per service is harder to run and debug; modular monolith instead.
- **SQLite** — fine for data, but sqlite-vec is young; RAG is planned, so Postgres + pgvector.
- **Electron** — heavier, no Android build.
- **Storing audio in the DB** — bloats it and slows backups.
- **Building a code editor from scratch** — use Monaco.
- **Direct `fs` calls in UI code** — breaks the plan to move files to the server later.
- **Chat models on the Pi** — no GPU; deferred to the home server. RAG embeddings are the exception: they run on the Pi until the rack, if fast enough.
- **An ORM (SQLAlchemy)** — data is simple and SQL is clearer; see [[2026-10-21-database-access-plain-sql]].
- **PowerSync / ElectricSQL** — not free software / read-path only; see [[2026-10-21-sync-rxdb]].
- **Foreign keys between modules, or between synced tables** — couple module schemas and break offline sync ordering (a row can arrive before the one it points to).

## Related
[[PRD]] · [[CLAUDE]] · [[risks]] · [[tasks]] · [[voice-recorder-prototype_spec]] · [[notes_spec]] · [[installed]] · [[2026-10-21-sync-rxdb]] · [[2026-10-21-database-access-plain-sql]] · [[2026-10-29-calendar-fullcalendar]] · [[2026-11-26-server-file-layout]] · [[projects_spec]]
