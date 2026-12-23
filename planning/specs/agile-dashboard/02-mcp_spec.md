# Sub-spec 02 — Agile dashboard: Claude access (MCP)

Part of [[agile-dashboard_spec]]. Track on branch `feature/agile-dashboard-mcp`, started from `feature/agile-dashboard` once [[00-contract_spec]] is merged. Runs beside [[01-server_spec]] and [[03-client_spec]].

## What it builds and why
The board's MCP endpoint, so a project's Claude chat reads and changes **its own project's** cards (parent spec: Claude access; decision [[2026-12-22-tasks-on-board-via-mcp]]), and the project template changes that point new projects at it:
1. `/mcp` with Claude's own token, board tools only, scoped to one project, every call logged, switched off when the token is empty.
2. The template's `.mcp.json`, and its `CLAUDE.md`, `planning/CONTEXT.md` and `create tasks` saying tasks live on the board.
3. Exact steps for Mihail's PC and the Pi (not done tonight: his machines).

## The endpoint
- Built with **`mcp` 2.4.0** (installed by the contract): `mcp.server.mcpserver.MCPServer` (v2's name for FastMCP), served with `streamable_http_app(stateless_http=True, json_response=True)`. Stateless: no session kept between requests, one worker is enough, and a server restart drops nothing.
- `board/mcp.py` replaces the contract's placeholder, keeping `app(state)`, `lifespan(mcp_app)` and `TRANSPORT_SECURITY` ([[00-contract_spec]], Results). `lifespan(mcp_app)` runs the SDK's session manager (`server.session_manager.run()`) of the server `app()` built. Build the `MCPServer` inside `app()`, not at import (each `create_app()` needs its own session manager). `main.py` routes `/mcp` and `/mcp/` to `app()` with the path unchanged, so dispatch to `server.session_manager.handle_request`, not to the Starlette app's own route — `board_contract_test.py` (`sdk_app`) shows the working pattern.
- **Host check:** settled by the contract: `TRANSPORT_SECURITY` turns the SDK's DNS-rebinding check off (it would answer `421` to the Pi's Tailscale name); pass it as `transport_security=`. The token is the real check, as for CORS in `main.py`. Keep a test with a `Host: raspberrypi.example.ts.net` header through the real auth wrapper.
- **Auth, in front of the SDK app** (a small ASGI wrapper in `board/mcp.py`), checked on every request in this order:
  1. Claude access off (`state.settings.claude_access` false) → `403 {"detail": "Claude access is off"}`.
  2. `Authorization: Bearer <CLAUDE_TOKEN>` wrong or missing → `401` (compared with `secrets.compare_digest`). The **API token is refused here too**, and the Claude token is refused on `/api` (the existing check).
  3. `X-Spaternum-Project: <folder>` missing → `400 {"detail": "X-Spaternum-Project is missing"}`; a folder of no active project (unknown or archived) → `404 {"detail": "no such project"}`. Found through `projects.ids_by_folder`.
  4. The project's id is handed to the tools for this request (a context variable or the request state), never taken from tool arguments.
- **Database:** tools use `state.pool`; sync SQL runs off the event loop (`anyio.to_thread.run_sync`, unless the SDK already runs sync tools in a thread — check). One connection and one transaction per tool call, committed when it returns.

## Tools
Every tool works on the request's project only. Columns are the ids `backlog`, `analysis`, `ready`, `in_progress`, `review`, `done` (each tool description lists them with their labels). Dates are `YYYY-MM-DD`. Tools call the service functions in `board/data.py` with the project id, so rules, ordering, durations and **live events** are the same as in the app ([[01-server_spec]]).

| Tool | Arguments | Returns |
|---|---|---|
| `list_cards` | `column?` | the board's cards in board order: id, title, column, blocked + reason, due date, feature (id and name), step and total days, comment count |
| `get_card` | `card_id` | the card with its description and comments (oldest first) |
| `create_card` | `title`, `description?`, `column?` (default `backlog`), `due_date?`, `feature_id?` | the new card |
| `move_card` | `card_id`, `column` | the card |
| `set_blocked` | `card_id`, `blocked`, `reason?` | the card |
| `set_due_date` | `card_id`, `due_date` (or null to clear) | the card |
| `edit_card` | `card_id`, `title?`, `description?` | the card |
| `add_comment` | `card_id`, `body` | the comment |
| `list_features` | — | the project's features: id, name, spec path |
| `create_feature` | `name`, `spec_path?` | the feature |
| `set_feature` | `card_id`, `feature_id` (or null to clear) | the card |

**No** archive, restore, comment edit, feature rename, or any other module's data (parent spec: "No archiving"; criterion 11).

## Logging
One line per tool call on the `spaternum.mcp` logger (stdout, like every request): `mcp <folder> <tool> <arguments> -> ok` or `-> error: <message>`. Long texts (description, body) are cut to 200 characters in the log. Refused requests (off, bad token, missing or unknown project) log one warning line with the reason and the client address, never the token sent.

## Errors returned to Claude
- A tool's failure comes back as an MCP tool error (`isError`) with a plain message, never an HTTP 500: "no such card in this project" (unknown, archived, other project's, or archived project's card — the same words, so nothing leaks), "unknown column 'x' — use one of …", "the title is empty", "the feature belongs to another project", "a feature named 'x' already exists", "the database is unavailable, try again later".
- A tool called with arguments of the wrong type → the SDK's validation error.

## Template (new projects)
In `src/server/spaternum/projects/template/`:
- **`.mcp.json`** (new):
  ```json
  {
    "mcpServers": {
      "spaternum": {
        "type": "http",
        "url": "${SPATERNUM_URL}/mcp",
        "headers": {
          "Authorization": "Bearer ${SPATERNUM_CLAUDE_TOKEN}",
          "X-Spaternum-Project": "{{FOLDER}}"
        }
      }
    }
  }
  ```
  No address and no token in the file (the repos can be public): both come from the PC's environment through Claude Code's `${VAR}` expansion in `url` and `headers`. Check the current Claude Code docs for `.mcp.json` before writing it, and adjust the keys if they changed.
- **`projects/files.py` `create`:** also fills placeholders in `.mcp.json`, and gains `{{FOLDER}}` (the project's folder). Only this change in `files.py`.
- **`CLAUDE.md`:** the `create tasks` command becomes: "Tasks live on the project's board in Spaternum, not in a file. Use the `spaternum` MCP tools: `list_cards` to see them, `create_card` (in Backlog unless asked otherwise), `move_card`, `set_blocked`, `add_comment`. Group them with features (`list_features`, `create_feature`, `set_feature`); a feature can point at its spec. If the tools aren't available, say so instead of writing `tasks.md`." The `[[tasks]]` link in its Related goes.
- **`planning/CONTEXT.md`:** the `tasks/tasks.md` row becomes "Tasks: on the project's board in Spaternum (MCP tools `list_cards` …) — check it first in a new session"; `[[tasks]]` leaves its Related.
- **`planning/tasks/tasks.md`** is removed from the template (parent spec: Moving existing projects — "the template no longer creates it"). Existing projects keep theirs.
- `tests/projects_test.py`: the two lines that read `planning/tasks/tasks.md` from a new project read `planning/risks/risks.md` instead; a new test checks `.mcp.json` is created with the folder filled in and no `{{`.
- [[projects_spec]] Template section: the tree and "`tasks/tasks.md` … start with a stub" updated in the same commit.

## Steps for Mihail (not done tonight — his machines)
**Replaced 2026-12-23 by [[settings_spec]]:** steps 1–4 are now one switch in Settings (the server makes and keeps the token; the PC app hands it to every chat it starts). The current steps are in `ops/CONTEXT.md`, "Claude's board access". The original steps stay below for the record.
Written here so they can be followed in the morning; the track copies them into `ops/CONTEXT.md` (a "Claude's board access" section).
1. **Make the token** (on the PC): `openssl rand -hex 32`.
2. **Pi:** add `CLAUDE_TOKEN=<token>` to `~/spaternum/ops/.env`, then `ops/update.sh` (or restart the `api` container) once this feature is on `main`. Check: `curl -s -o /dev/null -w '%{http_code}' -X POST https://<pi>.ts.net/mcp` answers `401` (on, token missing), not `403` (off).
3. **Dev server on the PC** (while testing before the Pi): the same line in `src/server/.env`.
4. **PC environment** for Claude Code, so `.mcp.json` can expand it in every chat the app starts in tmux: add to `~/.bashrc` **and** `~/.config/environment.d/spaternum.conf` (the desktop session, so the Tauri app and its tmux get it):
   ```
   SPATERNUM_URL=https://<pi>.<tailnet>.ts.net
   SPATERNUM_CLAUDE_TOKEN=<token>
   ```
   (`export` in front for `.bashrc`.) Log out and in, then `tmux kill-server` once no chat is open, so new chats see them.
5. **Approve once** (no prompt per project): in `~/.claude/settings.json` add `"enabledMcpjsonServers": ["spaternum"]` ([[projects_spec]], Chat → "Claude Code's questions answered ahead").
6. **Shared rules:** `ai/shared.md` lives only in the data folder (never in the repo), so it's changed by hand: add under the rules "Tasks live on each project's board in Spaternum, reached with the `spaternum` MCP tools; don't write `planning/tasks/tasks.md`." Then push `ai/`.
7. **Check:** in a new project's clone, `claude mcp list` shows `spaternum` connected; in a chat, "list the board" answers with the cards; moving a card shows on the phone's open board without a refresh.
8. **Existing projects** (spaternum and the others) have no `.mcp.json` yet: copy the template's file with the folder filled in, as part of the tasks import (not built tonight, parent spec: Moving existing projects).

## Owned files
`src/server/spaternum/board/mcp.py`, `src/server/tests/board_mcp_test.py` (new), `projects/template/.mcp.json` (new), `projects/template/CLAUDE.md`, `projects/template/planning/CONTEXT.md`, `projects/template/planning/tasks/tasks.md` (removed), `projects/files.py` (the placeholder change only), `tests/projects_test.py` (the lines above and one new test), [[projects_spec]] (Template section only), `ops/CONTEXT.md` (the new section only), this sub-spec (Results).

## Forbidden files
`board/data.py`, `board/routes.py`, `board/archive.py`, `board/models.py`, `board/migrations/` ([[01-server_spec]] and the contract — if a tool needs a service function that doesn't exist, report it); `main.py`, `config.py`, `live.py`, `pyproject.toml`, `uv.lock`; everything under `src/client/`; the parent spec.

## Tests, database, ports
- `TEST_DATABASE=spaternum_test_agile_mcp`. Tests use the SDK's in-process client or plain HTTP `POST /mcp` JSON-RPC through FastAPI's TestClient (stateless + JSON responses make that simple). If a real server is run (e.g. to try Claude Code against it), ports **8720–8729**.
- The track runs against the contract's simple `data.py`; once [[01-server_spec]] is merged, it reruns its tests on top (the order and durations then come from the real rules).
- `board_mcp_test.py`: off → 403; wrong token, API token, no token → 401; no project header → 400; unknown or archived folder → 404; a `Host` of a Tailscale name is accepted; `tools/list` shows exactly the eleven tools (no archive); each tool works on its project; a card of another project → "no such card in this project" for get, move, edit, comment, set_feature; a feature of another project → error; create and move send a board event (listen on `sync`); one log line per call (caplog), with long text cut and no token; the database down → a tool error, not a 500.

## Acceptance criteria (parent's, made testable)
- **11** — through `/mcp` a chat can list, create, move and comment on its own project's cards; it can't reach another project's cards (tests above), archive anything (no such tool), or anything outside the board (only these tools; the Claude token is refused on `/api` — test). "Without an approval prompt" depends on step 5 on Mihail's PC: **checked by Mihail**, not tonight.
- **9** (MCP half) — a change made through MCP sends the same board event as the app (test).
- **8** (MCP half) — scoping by the project header.
- **10** (MCP half) — the MCP tests pass.
- Parent "Rules" bullet — the template's `CLAUDE.md` and `create tasks` say tasks live on the board; `shared.md` by hand (step 6).

## Error and failure paths
- **Server down / Pi off:** Claude Code shows the `spaternum` server as failed; the chat says it can't reach the board (the `create tasks` wording tells it to say so, not to write `tasks.md`).
- **Token unset on the PC:** Claude Code can't expand `${SPATERNUM_CLAUDE_TOKEN}` and the server fails to load in that chat; the rest of the chat works. Step 4 fixes it.
- **Claude access off on the server:** `403` with "Claude access is off".
- **Database down:** tool error "the database is unavailable, try again later"; nothing half-written (one transaction per call).
- **Project archived while a chat is open:** the next call → `404` "no such project".
- **The MCP package fails to import:** the contract's `main.py` already starts without `/mcp`; the app is unaffected.
- **Bad arguments:** a tool error naming what's wrong, never a 500.

## What must keep working
`/api` with the app's token, unchanged; the event stream; new projects from the template (the tree, placeholders, first commit — existing tests); imports (no template, no `.mcp.json` added).

## Edge cases
- Two chats of the same project at once → both work (stateless).
- A folder header with odd characters (`../x`, spaces) → `404`, as any unknown folder (matched exactly against stored folders).
- A very long description from Claude → stored (no limit beyond Postgres); the log line cut.
- `create_card` with `column: "done"` → allowed (it's a column like any other); durations follow the rules.
- An imported project (no template) has no `.mcp.json`: no board access until one is added by hand (step 8).

## Out of scope
Archive and restore through MCP (parent spec); a switch in the app; per-project tokens; MCP over anything but Tailscale; changing `install.sh` to make the token; moving existing projects (tasks import, removing `[[tasks]]` links) — parent spec, after the board is live.

## Choices made overnight
- **The server address comes from an environment variable too** (`SPATERNUM_URL`), not written in `.mcp.json`: the server doesn't know its own Tailscale name, and the name stays out of public repos. The parent spec says the file holds "the server's address"; listed for Mihail.
- **The project is named by a header**, `X-Spaternum-Project: <folder>`, filled in from `{{FOLDER}}` when the project is made.
- **One Claude token for every project.** The project scoping stops a chat from touching another board **by mistake**; it isn't a wall against a chat that rewrites its own `.mcp.json`. Per-project tokens would need one environment variable per project. Listed for Mihail.
- **Stateless MCP with JSON answers**: fewer moving parts on the Pi, nothing lost on restart.
- **Logging to the server's stdout** (Docker keeps 50 MB), not a table: enough to see what Claude did; a table can come with the per-column stats.
- **Tool names and wording** above, and the `create tasks` text: for Mihail to confirm.
- **`tasks.md` leaves the template now**, with the rest of the template wording, rather than waiting for the import of existing projects.
- **Steps go into `ops/CONTEXT.md`**, where the Pi's setup already lives.

## Results (2026-12-23, track built)
- **Built:** `board/mcp.py` (auth wrapper → SDK session manager, the eleven tools, logging middleware), `board_mcp_test.py` (29 tests), the template's `.mcp.json`, `create tasks` and `planning/CONTEXT.md` wording, `tasks.md` out of the template, `{{FOLDER}}` in `files.py`, [[projects_spec]] Template section, `ops/CONTEXT.md` "Claude's board access".
- **Tool errors carry the SDK's prefix:** mcp 2.4.0 wraps every `ToolError` as `Error executing tool <name>: <message>`; the messages above follow it. The log line drops the prefix.
- **Logging is SDK middleware** (`MCPServer(middleware=...)`), so bad arguments and unknown tools get their line too.
- **Sync tools run in a thread** (the SDK calls `anyio.to_thread.run_sync` for non-async tools); the folder lookup in the wrapper is sent to a thread by hand. The database down during the lookup → `503 {"detail": "database unavailable"}`, as `/api`.
- **The project reaches the tools through the ASGI scope** (`spaternum.project`), read from `ctx.request_context.request.scope`: in stateless mode the SDK runs each request in its own task group, so a context variable set in the wrapper wouldn't reach the tool.
- **Answers are JSON written as text:** each tool returns one text content item holding the JSON of the card, comment, feature or list (no structured content).
- **Security pass (2026-12-23):** a NUL in the `X-Spaternum-Project` header → `404` (an unknown folder; it never reaches Postgres). A value the board refuses (a NUL in any text, a `spec_path` outside the project) is a tool error with the board's message; any other value Postgres refuses → "the database refused a value: …", never the SDK's bare "Error executing tool". `set_blocked` with `blocked: false` and a non-blank `reason` is refused ("a reason needs the card to be blocked"), as `PATCH` answers `422`; a blank reason is accepted.
- **Malformed ids** are "no such card in this project" (card) or "the feature belongs to another project" (feature), the same words as unknown ones. `set_blocked` with `blocked: false` clears the reason. Empty comment → "the comment is empty"; a bad date → "'x' is not a date — write it YYYY-MM-DD".
- **Cards as Claude sees them:** no project fields; `feature` as `{id, name}`; `list_cards` leaves out the description and timestamps (shorter), the other card answers include them.
- **Contract test changed:** `board_contract_test.py`'s placeholder test (`404 "Claude access isn't built yet"`) now expects the switch-off (`403`), still without a redirect.
- **Board events:** a test checks every MCP write reaches `data.changed`; another listens on `sync` and, while `changed` is the contract's stub, stands in for 01's body. Rerun after [[01-server_spec]] merges.
- **`.mcp.json` checked against the Claude Code docs (2026-12-23):** `type: "http"`, `url`, `headers`, `${VAR}` expanded in both. Two differences from the failure paths above: an unset variable doesn't stop the server loading — Claude Code warns in `claude mcp list` / `/mcp` and sends the `${VAR}` text as is (so the board answers `401`, or the address fails); and Claude Code reads some *credential* variables as empty in `url`/`headers` (its own `ANTHROPIC_*`, cloud ones, `NPM_TOKEN`…). `SPATERNUM_CLAUDE_TOKEN` isn't on the documented examples, but it couldn't be tried tonight: check step 7. **Checked by Mihail on 2026-12-23: it works** (token handed to the chat by the app, [[settings_spec]]).

## Related
[[agile-dashboard_spec]] · [[settings_spec]] · [[00-contract_spec]] · [[01-server_spec]] · [[03-client_spec]] · [[projects_spec]] · [[2026-12-22-tasks-on-board-via-mcp]] · [[2026-10-20-auth-tailscale-api-token]] · [[TECH]]
