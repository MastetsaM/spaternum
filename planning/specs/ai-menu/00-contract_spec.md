# Sub-spec 00 — Contract: the AI library as a special project

Part of [[ai-menu_spec]]. Builds everything the three tracks share, alone and first: how the `ai/` repo is named on the server, the PC and the client, the API shapes (with stubs), the Tauri command stubs, the route and the rail/bottom-bar entry, an empty AI screen, and the small changes that let the project page's pieces serve the AI page without changing what Projects does. The tracks then fill only their own files: [[ai-menu/01-server_spec]], [[ai-menu/02-pc_spec]], [[ai-menu/03-client_spec]].

**Branch:** `feature/ai-menu-contract`, from `feature/ai-menu`. Runs first and alone.

**Rebase on `main` after agile-dashboard merges (the orchestrator does it).** agile-dashboard changes `ProjectScreen.tsx`, `ProjectTabs.tsx`, `App.tsx`, `main.py`, `projects/__init__.py`, `projects/files.py` and `sync/live.ts`. Once it is in `main`, `feature/ai-menu` and this branch are rebased on it before any track starts, and the step "After the rebase" below is done on this branch. The tracks branch from the rebased, merged contract.

## How the `ai/` repo is named (the core of the contract)
A project could be called `ai` (folder `ai`, tmux `spaternum-ai`), so the library can't be "the project whose folder is `ai`". It is not a row in `projects` either: it has no status, client or archive. It gets names no project can have:

| Where | Name | Why it can't clash |
|---|---|---|
| Server, on disk | `DATA_DIR/ai/` (next to `DATA_DIR/projects/`) | already there ([[2026-11-26-server-file-layout]]) |
| API | `/api/ai/...` (its own routes) | not under `/api/projects/{id}` |
| Live events and client keys | project = `"ai"` (`AI_ID`) | project ids are UUIDs |
| PC "folder" key (Tauri commands, tmux) | `_ai` (`AI_FOLDER`) | a project folder is `[a-z0-9-]+`, never `_` |
| tmux sessions | `spaternum-_ai`, then `spaternum-_ai_2` and on | follows the project rule `spaternum-<folder>[_n]` with folder `_ai` |
| PC clone | `~/Documents/Spaternum/ai/` | already there (`projects.rs`, `prepare`) |
| Remote Control title | "AI", "AI 2", … | `remoteTitle("AI", AI_FOLDER, session)` already gives this |

So `ProjectReader`, `PhoneChat`, `ChatTerminal` and `ProjectTabs` work for the AI page by being given `projectId = "ai"` and `folder = "_ai"`, with no change to how they behave for projects.

## API (fixed here; stubs in this branch, filled by 01)
All under `/api/ai`, token required, online only. Code: a new router in the projects module, `spaternum/projects/ai.py`, because it shares `files.py`, the in-memory chat report and the watcher with projects (no reaching into another module).

| Call | Does | Answers | Stub in 00 |
|---|---|---|---|
| `GET /api/ai/tree` | every file and folder in `DATA_DIR/ai/`, `.git/` left out | `[TreeEntry]`; `404` "The AI library isn't set up on the server (files/ai/)." | `404` with that text |
| `GET /api/ai/file?path=` | one file's bytes, same headers as a project file (`X-Version`, `Cache-Control: no-store`) | bytes; `404`; `400` path outside | `404` |
| `PUT /api/ai/file?path=&base=` | save and commit (`Edit <path>`) | `Saved`; `409` changed; `404`; `400`; `413` over 4 MB | `404` |
| `GET /api/ai/chats` | the main chats from the PC's last report, AI first | `AiChatLinks` = `{reported_at, chats: [{session, remote}]}` | `{reported_at: <the report's>, chats: []}` |
| `POST /api/ai/chats/new` | the phone asks the PC for a new main chat | `{status: "asked"}` | answers, does nothing |
| `POST /api/ai/agents` `{name}` | makes `agents/<name>.md` from the template, commits it | `201 Created` = `{path, version}`; `409` taken; `422` bad name; `404` no library | `404` |
| `POST /api/ai/skills` `{name}` | makes `skills/<name>/SKILL.md` from the template, commits it | same | `404` |

**The PC's chat report grows by one optional field each way** (`PUT /api/projects/chats`, same route so the PC still sends one report):
- Body: `{chats: [ChatReport], main: [MainChat]}`; `main` defaults to `[]`, so an older PC app still works. `MainChat` = `{session, remote}`, `session` matching `^spaternum-_ai(_[0-9]{1,4})?$` (at most 4 digits since the fix round: the list is sorted by the number).
- Answer: `{status, start: [{folder, name}], start_main: bool}`; `start_main` defaults to `false`, and an older PC app ignores it. True when the phone asked for a main chat since the last report (several asks count as one, like a project's).
- Main chats never go in `chats`: the existing `ChatReport.session` pattern refuses `spaternum-_ai`, so a PC app that mixed them would get a `422` for the whole report. The client splits them (03).
- Live: a change in `main` sends `{"type":"chats","project":"ai"}`; a change in `ai/`'s `HEAD` sends `{"type":"files","project":"ai", ...}` (01). `live.py` needs no change: `files_event` and `chats_event` already take a string.

New models in `projects/models.py` (this branch): `MainSession`, `MainChat`, `AiChatLink`, `AiChatLinks`, `NewLibraryItem {name: str}` (the rule is checked in the route so the reason can be worded, not by a pattern), `LibraryItem {path, version}`; `ChatReports.main`, `ChatReported.start_main`.

## Server changes in this branch
- `projects/models.py`: the models above.
- `projects/ai.py` (new): the router with the stubs.
- `projects/__init__.py`: exports `ai_router`. Only the import line and `__all__` (agile-dashboard changes the same two lines: keep both).
- `main.py`: one line, `api.include_router(projects.ai_router)`, after `projects.router`.
- `projects/files.py`: the reusable part. `tree`, `read` and `write` get root-based twins, `tree_at(root)`, `read_at(root, path)`, `write_at(root, path, text, base)`, and the old ones become one-line wrappers over `projects_dir(data_dir) / folder`; plus `ai_dir(data_dir) = data_dir / "ai"`. No change in behaviour for projects. Nothing else in `files.py` is touched (agile-dashboard changes `create`).
- `projects/routes.py`: only the report: `report_chats` stores `reports.main` next to `chats` and answers `start_main: False`, and `chat_reports` gets the keys `"main": []` and `"start_main": False`. No event for `main` yet (01 adds it).
- Tests in `tests/ai_contract_test.py`: each stub answers its shape; an old-style report (no `main`) still works; a report with `main` keeps `chats` as before; `ChatReport` still refuses `spaternum-_ai`; the projects suite passes. One projects assertion compares the report's whole answer, so it gains `"start_main": False` (found while building: the answer can't grow a field without it).

## Tauri changes in this branch (stubs; filled by 02)
- New `src-tauri/src/ai.rs` with one command, `ai_sync(host: String) -> Result<AiSync, String>` (a `Result` so the phone can refuse), the stub answering `{state: "missing", pulled: false, linked: [], removed: [], clashes: [], error: "not built yet"}`. On mobile it refuses ("the AI library is linked on the PC").
  - `AiSync` = `{ state: "missing" | "clean" | "unpushed", pulled: bool, linked: [String], removed: [String], clashes: [String], error: Option<String> }`. `linked` = links made or already right, `removed` = links taken away because their target is gone, `clashes` = names left alone because something the app didn't make is there; names as `agents/<name>.md` and `skills/<name>`.
- `lib.rs`: `mod ai;` and `ai::ai_sync` in the handler list.
- Nothing else in Rust: `_ai` is refused by every chat command until 02 (it fails `clone_dir`'s check), so a stray call can't do anything.

## Client changes in this branch
- `projects/files.ts`: `AI_ID = "ai"` and `repoApi(id) = id === AI_ID ? "/api/ai" : "/api/projects/" + id`; `readFile`, `readVersion` and `saveFile` build their URL with it. Nothing else changes, so `ProjectReader` and drafts work for `projectId = "ai"`.
- `projects/remote.ts`: `getChatLinks` and `askNewChat` use `repoApi`. `startChatReports` is **not** changed here (03 owns it).
- `projects/chats.ts`: `AI_FOLDER = "_ai"` and `AI_NAME = "AI"`. The existing functions already give `spaternum-_ai`, `spaternum-_ai_2`, "AI 2".
- `screens/ProjectTabs.tsx`: the `project` prop's type becomes `Pick<Project, "folder" | "name">` (it uses only those). No other change.
- `screens/ProjectScreen.tsx`: `FileTree` is exported and takes an optional `href?: (path: string) => string` (default: the project link as today). Three lines; nothing else.
- `ai/ai.ts` (new): the names and types only: `AiSync` (the Tauri shape), `aiSync(settings)` calling `ai_sync`, `createAgent(settings, name)` / `createSkill(settings, name)` calling the routes and answering `{path, version}`. 03 adds the rules.
- `screens/AiScreen.tsx` (new): renders `<Layout title="AI">` with "Loading…" and nothing else; 03 fills it.
- `App.tsx`: one route, `{ path: "/ai", element: connected(<AiScreen />) }`, after the projects routes.
- `layout/Layout.tsx`: one entry in `SECTIONS` after Projects: `{ to: "/ai", label: "AI", icon: Bot }` (lucide's `Bot`, imported on its own line so it doesn't touch the shared icon list).
- `api/schema.ts`: regenerated (`API_SCHEMA_URL=http://127.0.0.1:8780/openapi.json pnpm gen:api` with this branch's server running).
- `src/CONTEXT.md`: rows for `projects/ai.py`, `ai/`, `AiScreen`, `ai.rs`; one line on the `ai` / `_ai` names.

## After the rebase on `main` (agile-dashboard merged)
- `ProjectTabs.tsx`: agile-dashboard makes `board`, `onBoard` and `boardView` required. Make them optional, and show the Board button only when `boardView` is given (`boardView !== undefined`). The AI page passes none, so it has no Board tab; Projects passes all three as now.
- `projects/__init__.py`, `main.py`, `App.tsx`, `files.py`: keep both sides (only adjacent lines).
- Run the whole server and client suites again; Projects' tests and agile-dashboard's must pass.

## Owned files
New: `src/server/spaternum/projects/ai.py`, `src/server/tests/ai_contract_test.py`, `src/client/src-tauri/src/ai.rs`, `src/client/src/ai/ai.ts`, `src/client/src/ai/ai_contract_test.ts` (criterion 4's test), `src/client/src/screens/AiScreen.tsx`.
Changed (only as listed above): `projects/models.py`, `projects/__init__.py`, `projects/files.py`, `projects/routes.py` (report only), `main.py`, `src-tauri/src/lib.rs`, `projects/files.ts`, `projects/remote.ts` (two URLs), `projects/chats.ts` (constants), `screens/ProjectTabs.tsx` (prop type; after the rebase, the Board props), `screens/ProjectScreen.tsx` (`FileTree`), `App.tsx`, `layout/Layout.tsx`, `api/schema.ts`, `src/CONTEXT.md`, `tests/projects_test.py` (the one report assertion above), and `planning/specs/projects_spec.md` (the `PUT /api/projects/chats` row: `main` and `start_main`).

## Forbidden files
`projects/watcher.py`, `projects/data.py`, `live.py`, `src-tauri/src/projects.rs`, `src-tauri/src/chats.rs`, `screens/ProjectReader.tsx`, `screens/PhoneChat.tsx`, `screens/ChatTerminal.tsx`, `projects/openFiles.ts`, `projects/liveFile.ts`, `sync/**`, `App.css`, `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Cargo.toml`. No new packages. If one must change, stop and report.

## Test setup
- `TEST_DATABASE=spaternum_test_ai_contract`.
- API on port 8780 (`uv run --env-file .env uvicorn spaternum.main:app --port 8780` with `DATA_DIR` pointing into the scratch folder), Vite on 1451 (`pnpm vite --port 1451 --strictPort`).
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/ai-menu-contract/`. Any test `ai/` repo is made there with `git init`; never Mihail's real repos, `~/.claude`, his tmux sessions or the Pi.
- Checks: `uv run pytest` (whole suite), `pnpm test`, `pnpm build`, `cargo test` in `src-tauri`.

## Acceptance criteria
1. The server starts; `GET /openapi.json` has every route and model above with the shapes given.
2. `PUT /api/projects/chats` with only `chats` answers as before plus `start_main: false`; with `main` it stores both lists; a `main` entry with a project-style session is refused (`422`), and a `chats` entry with `spaternum-_ai` is refused (`422`).
3. The whole server suite passes, the projects tests unchanged.
4. `pnpm build` and `pnpm test` pass; `readFile(s, "ai", p)` asks `/api/ai/file`, `readFile(s, <uuid>, p)` asks `/api/projects/<uuid>/file` (test).
5. The rail and the bottom bar show AI after Projects; `/#/ai` shows the empty AI screen.
6. The project page looks and works as before (tabs, tree links, reader, chats): checked by rendering it once in offscreen WebKit with Tauri stubbed (see the memory note "Check the PC app myself").
7. `cargo test` passes; `ai_sync` is registered and answers the stub.

## Error and failure paths
- A stub route answers a clear `404` text, so the client track can show it as the server's message.
- Nothing in this branch can start a chat or touch a clone for `_ai`.

## Must keep working
Every project route, the PC's chat report from an older app, project chats and tabs, the Board tab after the rebase.

## Out of scope
Everything the stubs stand for: 01, 02 and 03.

## Choices made overnight
- **Own routes `/api/ai/...`, not a special row in `projects`.** A row would show in the grid, the Archive page and the board's project lists, each needing an exception; a fixed path needs none. The router lives in the projects module because it shares its files code, chat report and watcher.
- **Names `ai` (API, events, client keys) and `_ai` (PC, tmux).** Neither can be a project id or folder. `spaternum-_ai` keeps the existing `spaternum-<folder>[_n]` rule, so the chat-number code is reused as is.
- **Main chats in their own list in the same report**, `main`, and `start_main` in the answer, both optional, so an old PC app and an old server keep working.
- **`404` when the server has no `ai/`**, with the text above, instead of an empty tree: an empty tree would look like an empty library.
- **Rail icon:** lucide `Bot`; label "AI".

## Results
Built 2026-12-23 on `feature/ai-menu` (after the rebase on agile-dashboard, so "After the rebase" is done here too).
- Real: the models and the report's `main` / `start_main` (stored, `start_main` always `false`), `files.tree_at` / `read_at` / `write_at` / `ai_dir` with the project functions as wrappers, `repoApi` and the constants, `FileTree` with `href`, `ProjectTabs` with an optional Board, the route and the rail/bottom-bar entry.
- Stubs: every `/api/ai` body (the file routes and creates answer the no-library `404`; chats answer an empty list with the report's time), `ai_sync`, `AiScreen`.
- Checked: the project page at PC and phone widths in offscreen WebKit (tabs Files, Board, chats, New chat; tree links; reader; Board tab) and `/#/ai` at both widths with AI after Projects; no errors from the app.

## Related
[[ai-menu_spec]] · [[ai-menu/01-server_spec]] · [[ai-menu/02-pc_spec]] · [[ai-menu/03-client_spec]] · [[projects_spec]] · [[agile-dashboard_spec]] · [[2026-11-26-server-file-layout]] · [[CONTEXT]]
