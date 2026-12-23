# Sub-spec 00 — Agile dashboard: the contract

Part of [[agile-dashboard_spec]]. Built **first and alone**, on branch `feature/agile-dashboard-contract`; the three tracks ([[01-server_spec]], [[02-mcp_spec]], [[03-client_spec]]) start from it once it's merged into `feature/agile-dashboard`.

## What it builds and why
Everything the tracks share, so they never edit the same file: the tables, the API shapes, the routes (working, with simple logic), the live event, the archive hooks, the Claude token setting, the MCP package and mount point, the client types and calls, and the client wiring (routes, the Board tab slot, the All boards button). After this, each track only fills its own files.

The design is in the parent spec: Columns, Card fields, Durations, Comments, Archiving, All boards, Claude access. This page pins down names and shapes only.

## Names
- Server module: `spaternum/board/` — tables prefixed `board_`, routes under `/api/board`, archive module name `board`, archive type `card`.
- Column ids (stored, sent, used by MCP): `backlog`, `analysis`, `ready`, `in_progress`, `review`, `done`, in that order. Labels (Backlog, Analysis, Ready, In Progress, Review, Done) are the client's.

## Tables — `board/migrations/001_board.sql`
Online only: no `seq`, no sync trigger (like `projects`, `clients`). Foreign keys only **inside** the module; `project_id` has none ([[2026-10-20-architecture-modular-monolith]]).

```
board_features
  id          uuid PK            -- server-made
  project_id  uuid NOT NULL      -- projects module, no FK
  name        text NOT NULL
  spec_path   text NULL          -- path inside the project, e.g. planning/specs/notes_spec.md
  created_at, updated_at  timestamptz NOT NULL DEFAULT now()
  UNIQUE (project_id, lower(name))   -- as a unique index

board_cards
  id             uuid PK
  project_id     uuid NOT NULL
  title          text NOT NULL
  description    text NOT NULL DEFAULT ''      -- Markdown
  column_id      text NOT NULL DEFAULT 'backlog' CHECK (column_id IN (the six ids))
  blocked        boolean NOT NULL DEFAULT false
  blocked_reason text NOT NULL DEFAULT ''
  due_date       date NULL
  feature_id     uuid NULL REFERENCES board_features(id)
  created_at, updated_at  timestamptz NOT NULL DEFAULT now()
  archived_at    timestamptz NULL              -- NULL = on the board
  INDEX (project_id) WHERE archived_at IS NULL

board_moves                                    -- history: one row per move, and one for the creation
  id          bigint GENERATED ALWAYS AS IDENTITY PK
  card_id     uuid NOT NULL REFERENCES board_cards(id)
  from_column text NULL                        -- NULL = the card was created here
  to_column   text NOT NULL
  moved_at    timestamptz NOT NULL DEFAULT now()
  INDEX (card_id, moved_at)

board_comments
  id          uuid PK
  card_id     uuid NOT NULL REFERENCES board_cards(id)
  body        text NOT NULL                    -- Markdown
  created_at, updated_at  timestamptz NOT NULL DEFAULT now()
  edited_at   timestamptz NULL                 -- set when the body changes after posting
  INDEX (card_id, created_at)
```
`column_id`, not `column`: `column` is a reserved word in SQL. The API calls it `column`.

Add `"board"` to `MODULES` in `migrate.py` (after `clients`).

## API — all under `/api/board`, token required
Shapes (Pydantic in `board/models.py`, final):

```
Column  = Literal["backlog","analysis","ready","in_progress","review","done"]
Card    = {id, project_id, project_name, title, description, column, blocked, blocked_reason,
           due_date: date|null, feature_id: uuid|null, comment_count: int,
           step_days: int, total_days: int, created_at, updated_at}
CardDetail = Card + {comments: [Comment]}          -- comments oldest first
Comment = {id, card_id, body, created_at, updated_at, edited_at: datetime|null}
Feature = {id, project_id, name, spec_path: str|null, created_at, updated_at}
NewCard     = {title (stripped, ≥1 char), description = "", column = "backlog",
               due_date = null, feature_id = null, blocked = false, blocked_reason = ""}
CardChange  = {title?, description?, due_date?, feature_id?, blocked?, blocked_reason?}
              -- only the fields sent change; due_date / feature_id sent as null clear them
CardMove    = {column: Column}
NewComment  = {body (stripped, ≥1 char)}          -- also the shape of a comment edit
NewFeature  = {name (stripped, ≥1 char), spec_path = null}
FeatureChange = {name?, spec_path?}               -- spec_path null clears it
BoardArchived = {status: "archived"}
```

| Call | Does | Answers |
|---|---|---|
| `GET /api/board/projects/{project_id}/cards?feature=` | the project's cards on the board, in board order (see below); `feature` optional | `[Card]`; `404` project unknown or archived |
| `GET /api/board/cards?project=&feature=` | **All boards**: cards of every non-archived project; both filters optional | `[Card]` |
| `POST /api/board/projects/{project_id}/cards` `NewCard` | creates a card, and its first `board_moves` row (`from_column` NULL) | `201 Card`; `404` project; `422` blank title, unknown column, feature of another project |
| `GET /api/board/cards/{id}` | one card with its comments | `CardDetail`; `404` unknown, archived, or its project archived |
| `PATCH /api/board/cards/{id}` `CardChange` | changes the fields sent; `updated_at` = now | `Card`; `404`; `422` |
| `POST /api/board/cards/{id}/move` `CardMove` | moves it; same column = nothing happens, no history row | `Card`; `404`; `422` unknown column |
| `POST /api/board/cards/{id}/archive` | sets `archived_at` | `BoardArchived`; `404` unknown or already archived |
| `POST /api/board/cards/{id}/comments` `NewComment` | adds a comment | `201 Comment`; `404`; `422` blank |
| `PATCH /api/board/comments/{id}` `NewComment` | edits a comment; `edited_at` = now if the body changed | `Comment`; `404` comment unknown or its card archived; `422` blank |
| `GET /api/board/projects/{project_id}/features` | the project's features, by name | `[Feature]`; `404` project |
| `POST /api/board/projects/{project_id}/features` `NewFeature` | creates one | `201 Feature`; `404`; `409` name already used in this project (case ignored); `422` blank |
| `PATCH /api/board/features/{id}` `FeatureChange` | renames it or changes its spec | `Feature`; `404`; `409`; `422` |

- `project_name` comes from the projects module's public functions, never its table.
- Restore goes through the Archive page: `POST /api/archive/board/{id}/restore`.
- Every route declares `response_model` (the existing test requires it).
- **What the contract implements for real:** every route above with plain SQL in `board/data.py` (inserts, updates, the creation and move history rows, comments, features, the 404/409 checks above), and — built here after all, see Results — the feature check (`Invalid("the feature belongs to another project")`, unknown id too) and hiding archived projects' cards (All boards, and 404 on every one-card call). **Stubbed for [[01-server_spec]]:** `step_days` and `total_days` are `0` (`with_durations`); cards are ordered by `created_at` (`board_order`); no live events (`changed(conn, project_id)`, called after every write that changed something); the blocked rules. The stub functions keep their final names and arguments, with a docstring saying what the track adds.
- `board/data.py` functions are the module's **service layer**: the routes and the MCP tools both call them, so rules and live events live in one place. Each takes `conn` first and a `project_id` where it scopes a call (MCP passes its project, the routes pass `None` = any project). Names: `list_cards(conn, project_id, feature_id=None)`, `list_all_cards(conn, project_id=None, feature_id=None)`, `get_card(conn, id, project_id=None)`, `create_card(conn, project_id, new)`, `change_card(conn, id, fields, project_id=None)`, `move_card(conn, id, column, project_id=None)`, `archive_card(conn, id)`, `add_comment(conn, card_id, body, project_id=None)`, `edit_comment(conn, id, body)`, `list_features(conn, project_id)`, `create_feature(conn, project_id, name, spec_path)`, `change_feature(conn, id, fields, project_id=None)`. They return dicts in the API shapes, or `None` for "not found"; they raise `board.data.Invalid` (→ 422) and `board.data.Taken` (→ 409).

## Live event
`live.py` gains `board_event(project) -> '{"type":"board","project":"<id>"}'`: "this project's board changed" (a card, comment or feature). Sent by [[01-server_spec]]; the contract only adds the function and its test.

## Archive hooks
- `board/archive.py`: `list_archived(conn)` — one entry per archived card whose project is **not** archived: `{type: "card", id, title: "<card title> (<project name>)", archived_at, items: 0}`. `restore(conn, id)` — clears `archived_at`, `updated_at` = now; `False` if nothing archived has that id, or its project is archived (security pass, 2026-12-23 — see [[01-server_spec]] Results).
- `board/__init__.py` exports `router`, `list_archived`, `restore`. Added to `MODULES` in `archive/__init__.py` and to the `type` comment there.
- `ArchivedItem` keeps its shape: the project's name goes in the title, so the Archive page needs no new field (select-several changes that page tonight too — [[select-several_spec]]).

## Projects module — public functions
`projects/__init__.py` also exports `get(conn, id)` and `list_projects(conn)` (they already exist in `projects/data.py`) and `ids_by_folder(conn, folders)`. No new SQL in projects; the board reads names and ids only through these.

## Claude token setting (switch-off)
- `config.py`: optional `CLAUDE_TOKEN` → `Settings.claude_token: str` (default `""`).
- **Off** when empty, or when it equals `API_TOKEN` (then a warning is logged at start: "CLAUDE_TOKEN must differ from API_TOKEN; Claude access is off"). Turning it off = removing it from `.env` and restarting.
- `Settings.claude_access` (property): `bool`, true only when on.
- `.env.example` (server and `ops/`) and `ops/docker-compose.yml` (`CLAUDE_TOKEN: ${CLAUDE_TOKEN:-}`) get the line, with a comment: "Claude's own token for the board's MCP (/mcp). Empty = off."
- The `/api` token check is untouched: the Claude token never opens `/api`.

## MCP package and mount
- Package: **`mcp` 2.4.0** (the official Python MCP SDK, MIT, on PyPI). Checked 2026-12-22 in a scratch copy of the server: `uv add mcp==2.4.0` resolves without changing any version already locked (it adds starlette 1.9.0's companions such as `sse-starlette`, `httpx2`, `pyjwt`; FastAPI 0.150.0 and Pydantic 2.14.1 stay). Version 2 renamed `FastMCP` to `mcp.server.mcpserver.MCPServer`: v1 examples on the web don't work as written.
- Install it in this sub-spec (`uv add mcp==2.4.0` in `src/server`), so no track touches `pyproject.toml` or `uv.lock`. Log it in `/home/MastetsaM/Documents/ClaudeNow/wiki/installed.md` (date, name, why) and pin it in [[TECH]] (Phase 1 table, "installed").
- `board/mcp.py` (filled by [[02-mcp_spec]]) exposes `app(state) -> ASGI app`, `lifespan(mcp_app)` (an async context manager, given what `app()` returned) and `TRANSPORT_SECURITY`. `state` is the FastAPI `app.state`, read at request time for `state.pool` and `state.settings` (the pool opens later, in the lifespan). The contract writes a placeholder: `app(state)` answers every request `404 {"detail": "Claude access isn't built yet"}`; `lifespan()` does nothing.
- `main.py`: two exact routes, `/mcp` and `/mcp/`, both to `board_mcp.app(app.state)`, outside the `/api` router (it has its own token); the lifespan enters `board_mcp.lifespan(mcp_app)` after the pool opens. **Not `app.mount`**: a Mount answers `POST /mcp` with a redirect to `/mcp/`, which an MCP client may not follow (settled, see Results). The request reaches the app with its path unchanged.

## Client
- `api/schema.ts` regenerated from the contract's server: run it on port 8700 (`uvicorn ... --port 8700`) and `API_SCHEMA_URL=http://127.0.0.1:8700/openapi.json pnpm gen:api`.
- `board/board.ts` (new): types from the schema (`Card`, `CardDetail`, `Comment`, `Feature`, `Column`), `COLUMNS` (ids and labels in order), and one function per route (`listCards`, `listAllCards`, `getCard`, `createCard`, `changeCard`, `moveCard`, `archiveCard`, `addComment`, `editComment`, `listFeatures`, `createFeature`, `changeFeature`), plus `errorMessage(e)`: status 0 → "The board needs the server — it isn't reachable."; a JSON `detail` string → that text; otherwise "Server error N". Tests: `board/board_test.ts` (column order, `errorMessage`).
- `sync/live.ts`: `LiveEvent` gains `{type: "board"; project: string}`; `parseLive` accepts it; `touchesBoard(event, project | null)` — true on a reconnect, or a board event for that project (`null` = any project, for All boards). Tests in `sync/live_test.ts`.
- **Wiring, so [[03-client_spec]] only fills its own files:**
  - `screens/BoardTab.tsx` (new): `export function BoardTab({ project }: { project: Project })`, placeholder text "The board is coming." in `--muted`.
  - `screens/AllBoardsScreen.tsx` (new): a `Layout` titled "All boards" with `back="/projects"` and the same placeholder.
  - `App.tsx`: route `/projects/boards` → `AllBoardsScreen`, placed **before** `/projects/:projectId`.
  - `ProjectsScreen.tsx`: an **All boards** button (lucide `SquareKanban`) in the `new-buttons` row, after Import, linking to `/projects/boards`.
  - `ProjectTabs.tsx` (PC) and `ProjectScreen.tsx` (phone): a **Board** tab (lucide `SquareKanban`, title and aria-label "Board") right after the Files tab. The address `?board=1` shows it (so All boards and Back can link to it; [[03-client_spec]] adds `&card=<id>`). On the PC choosing it sets `?board=1` with `replace`; opening a file, Files or a chat leaves it. On the phone the row with Files and Board always shows (today it shows only when files are open), and the open file tabs follow. `ProjectScreen` passes `project` to `<BoardTab>`.
  - `archive/archive.ts`: `{type: "card", label: "Cards"}` in `FILTERS` (after Clients) and `card: "Card"` in the type labels. Nothing else on the Archive page; `ArchiveScreen.tsx` is not touched.
- **No new client packages.**

## Owned files
Server: `board/__init__.py`, `board/models.py`, `board/migrations/001_board.sql`, `board/data.py` (first version), `board/routes.py` (first version), `board/archive.py` (first version), `board/mcp.py` (placeholder), `main.py`, `config.py`, `migrate.py`, `live.py`, `archive/__init__.py`, `projects/__init__.py`, `src/server/.env.example`, `pyproject.toml`, `uv.lock`, `tests/board_contract_test.py`, `tests/live_test.py` (the new case only).
Ops: `ops/docker-compose.yml` (one env line), `ops/.env.example`.
Client: `api/schema.ts`, `board/board.ts`, `board/board_test.ts`, `sync/live.ts`, `sync/live_test.ts`, `screens/BoardTab.tsx` (placeholder), `screens/AllBoardsScreen.tsx` (placeholder), `App.tsx`, `ProjectsScreen.tsx`, `ProjectTabs.tsx`, `ProjectScreen.tsx`, `archive/archive.ts`, `archive/archive_test.ts`.
Docs: `src/CONTEXT.md` (rows for every new file, including the tracks' files, each described by its job), [[TECH]] (the `mcp` pin), `installed.md`.

## Forbidden files
Everything else, in particular `ArchiveScreen.tsx` (select-several), `ProjectReader.tsx`, the project template, `projects/files.py`, other modules' tables.

## Tests, database, ports
- `TEST_DATABASE=spaternum_test_agile_contract`. Server for the schema: ports **8700–8709**; Vite (if needed) **1430**. The client has no `node_modules` in a new worktree: `pnpm install --frozen-lockfile` first.
- `tests/board_contract_test.py`: every route answers its shape on the happy path; the 404s (unknown project, archived project, unknown card, archived card), the 409 (feature name, case ignored), the 422s (blank title, unknown column, blank comment); a move to the same column adds no history row; creation adds one; the archive page lists a card with its project's name and restores it; a card of an archived project isn't listed; `/api/board/...` refuses a missing token (401); `/mcp` answers the placeholder 404; `CLAUDE_TOKEN` empty or equal to `API_TOKEN` → `claude_access` false.
- All existing server tests (`uv run --env-file .env pytest`), `pnpm test` and `pnpm build` pass.

## Acceptance criteria (done when…)
1. `migrate.py` creates the four tables on an empty database and on a copy of the current one; running it twice applies nothing new.
2. Every route in the table exists with its final shape and the error answers listed; `/openapi.json` shows them.
3. `schema.ts` is regenerated and `board/board.ts` compiles against it.
4. The Archive page's list contains archived cards as type `card` and restores them (server test); the filter shows "Cards".
5. `/mcp` is mounted outside `/api`; the Claude token setting is read, and is off when empty or equal to the API token.
6. The Board tab and the All boards button exist and open the placeholders, on PC and phone layouts; `#/projects/<id>?board=1` opens the Board tab.
7. `mcp==2.4.0` is installed, logged and pinned.
8. All tests and the client build pass.

## Error and failure paths
- **Database down:** routes answer `503` through the existing handler — nothing new to add, but `board_contract_test.py` doesn't need to cover it (the foundation test does).
- **Bad input:** Pydantic answers `422`; `data.Invalid` → `422` with a plain `detail`; `data.Taken` → `409`.
- **Unknown / archived:** `404` with a plain `detail` ("no such card", "no such project", "no such comment", "no such feature").
- **Migration failure:** `migrate.py` rolls back that file and stops (existing behaviour); the server still starts without the board's tables, and only board routes fail.
- **MCP package import fails at start** (e.g. a broken install): the server must still start without `/mcp` — `main.py` catches `ImportError` from `board.mcp`, logs it, and mounts nothing. The rest of the app keeps working.
- **Client:** no screen behaviour yet beyond placeholders; `errorMessage` covers status 0 / detail / other.

## What must keep working
Every existing route and screen. The Archive page's other types. The project page's Files, file tabs, side by side and chats (the Board tab is one more tab). The existing event stream: table names and the files/chats events unchanged.

## Edge cases
- A project archived and restored: its cards come back as they were (nothing is written to them).
- Two features named "Notes" and "notes" in one project → `409`. The same name in two projects is fine.
- A `due_date` sent as a datetime string → `422` (dates only).
- `PATCH` with no fields → the card unchanged, `updated_at` unchanged.

## Out of scope
Durations, ordering, live events, feature-project check (→ [[01-server_spec]]); MCP tools and auth (→ [[02-mcp_spec]]); every real screen (→ [[03-client_spec]]).

## Choices made overnight
- **Module name `board`**, routes `/api/board/...`, archive type `card`: short, and "agile-dashboard" is the feature's name, not a word anyone types.
- **`column_id` in SQL, `column` in the API**: `column` is reserved in SQL.
- **The service layer is `board/data.py`**, called by both routes and MCP: one place for rules and live events, so a change made by Claude sends the same event as one made in the app (criterion 9).
- **Project names in All boards and the Archive page** come through the projects module's public functions. The parent spec said "reads project IDs only"; names are needed to show "each card showing its project's name". Parent spec updated.
- **The project's name in the archived card's title** — "Fix login (Kinodylo Whop)" — instead of a new field, to keep the Archive page change tiny while select-several reworks that page.
- **Cards of an archived project aren't listed on the Archive page**: restoring the project brings them back; listing them would offer a restore that changes nothing visible.
- **Claude access off = `CLAUDE_TOKEN` empty**, switched by editing `.env` and restarting; refused when equal to the API token. No switch in the app tonight.
- **`mcp` 2.4.0**, the newest; the major version is new, so the track uses the v2 docs.
- **Board tab address `?board=1`**, so Back on Android and links from All boards work.
- **UI text** for Mihail to confirm: "All boards" (button), "Board" (tab), "Cards" (Archive filter), "Card" (type label), "The board is coming." (placeholder, gone once [[03-client_spec]] lands), "The board needs the server — it isn't reachable." (offline line).

## Results (2026-12-22, contract built)
- **`/mcp` without a redirect:** `main.py` adds `/mcp` and `/mcp/` as plain routes (wrapped in `AsgiEndpoint`, because Starlette takes a plain function as a GET-only handler). `board_contract_test.py` runs a real `mcp` 2.4.0 server through `create_app()` and gets `200` on `POST /mcp` and `POST /mcp/` with `follow_redirects=False`. For [[02-mcp_spec]]: the path arrives as it is, so dispatch to `server.session_manager.handle_request` (after calling `server.streamable_http_app(...)` once to create the session manager), not to the Starlette app's own `/mcp` route. Build the `MCPServer` inside `app()`, not at import: each `create_app()` (each test) needs a fresh session manager, whose `run()` works only once.
- **Host check:** `board/mcp.py` has `TRANSPORT_SECURITY = TransportSecuritySettings(enable_dns_rebinding_protection=False)`, with a comment: Tailscale plus Claude's token are the boundary (as for CORS). A test shows the SDK's default answers `421` to `Host: raspberrypi.example.ts.net` and ours answers `200`. The SDK still requires `Content-Type: application/json` on `POST`.
- **Built beyond the stubs:** the feature check (otherwise an unknown `feature_id` hit the foreign key and answered `500`), and hiding archived projects' cards in `list_all_cards` (their names aren't available through `projects.list_projects`, so the stub would have had nothing to show). [[01-server_spec]] keeps them and adds its tests.
- **Shapes added:** `CardChange` and `FeatureChange` refuse `null` for the fields that can't be cleared (`title`, `description`, `blocked`, `blocked_reason`, `name`) with `422`. `due_date` accepts only `YYYY-MM-DD` (a datetime string or a number → `422`). A `spec_path` that is empty or spaces is stored as `null`.
- **`lifespan(mcp_app)`** instead of `lifespan()`: the session manager belongs to the app `app()` built.
- **Client wiring:** `ProjectScreen` reads `?board=1` and renders `<BoardTab project>` for both layouts (passed to `ProjectTabs` as `boardView`). The Board button is `BoardTabButton` in `ProjectTabs.tsx`, placed through a new `afterFiles` slot of `FileTabButtons`. On the PC choosing it replaces the address; on the phone it adds to the history (as opening a file does there), so Back returns to the files. Back to an address without `?board=1` leaves the tab. `board.ts` types `CardChange` by hand (only `due_date` and `feature_id` nullable), since the generated type allows `null` everywhere. Checked in an offscreen WebKit at PC width and with an Android user agent: the All boards button opens the placeholder, `#/projects/<id>?board=1` opens the Board tab, Files and a new chat leave it; no errors.

## Related
[[agile-dashboard_spec]] · [[01-server_spec]] · [[02-mcp_spec]] · [[03-client_spec]] · [[archive_spec]] · [[projects_spec]] · [[TECH]] · [[2026-10-20-architecture-modular-monolith]] · [[2026-12-22-tasks-on-board-via-mcp]] · [[select-several_spec]]
