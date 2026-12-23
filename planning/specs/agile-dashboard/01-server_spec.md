# Sub-spec 01 — Agile dashboard: server board logic

Part of [[agile-dashboard_spec]]. Track on branch `feature/agile-dashboard-server`, started from `feature/agile-dashboard` once [[00-contract_spec]] is merged. Runs beside [[02-mcp_spec]] and [[03-client_spec]].

## What it builds and why
The rules behind the board, in the service layer the routes and the MCP tools share (`board/data.py`), replacing the contract's stubs:
- **Durations** from the move history (parent spec: Durations).
- **Order within a column** (parent: Order within a column).
- **The feature check**: a card's feature belongs to its project.
- **Hiding archived projects' boards** (parent: Archiving, All boards).
- **Live events** on every change (parent: Claude access → Live; Inputs and outputs).
- **Comments**: the `edited_at` rule (parent: Comments).
- **Latest write wins**, as online modules do it here.

API shapes and routes are fixed by [[00-contract_spec]]; this track doesn't change them. If a shape turns out wrong, stop, write it under Results, and leave it for the orchestrator (the client track codes against it).

## Rules in detail

### Durations (`board/durations.py`, pure functions, no SQL)
Input: the card's moves in time order (`from_column`, `to_column`, `moved_at`; the first has `from_column` NULL, at creation) and "now". Output: `step_seconds`, `total_seconds`; the API sends `step_days = step_seconds // 86400` and `total_days` likewise (whole days, rounded down, so under a day is `0`).
- **Step:** time since the last move into the current column. Moving back to a column it was in before starts from zero (only the last move counts).
- **Total:** time since creation, **minus the time spent in Done**: it's a stopwatch that stops at Done and runs again when the card leaves Done.
- **In Done:** both show the values they had at the moment the card reached Done: the step is the time it spent in the column before Done, the total is up to that moment.
- **Leaving Done:** the step starts from zero in the new column; the total carries on from where it stopped.
- Moving Done → Done doesn't happen (a same-column move adds no row, [[00-contract_spec]]).
- Archived time isn't special: a restored card's clocks include the time it was archived.
- Examples (tests): created Mon 09:00 in Backlog, now Mon 20:00 → `0d / 0d`. Created day 0, Analysis day 2, now day 5 → `3d / 5d`. Review → Done on day 10, now day 30 → step = days in Review, total `10d`. Done → In Progress on day 30, now day 32 → `2d / 12d`. Backlog → Analysis → Backlog: step counts from the return.

### Order within a column
In `list_cards` and `list_all_cards`, the result is grouped by column in the column order, and within a column:
1. `due_date` ascending, no due date last (an overdue date is the closest, so it comes first);
2. then `total_seconds` descending (old work surfaces);
3. then `created_at`, then `id`, so the order is stable.
Computed in Python after loading the cards and their moves (one query for the moves of all listed cards — no query per card).

### Feature check
`create_card` and `change_card` raise `Invalid("the feature belongs to another project")` if `feature_id` is set and isn't one of the card's project's features. Unknown feature id → same error.

### Archived projects
- `list_all_cards` only lists cards whose project is active, via `projects.list_projects(conn)`; the `project` filter, if it names an archived or unknown project, answers an empty list (not an error).
- Every call on one card (`get_card`, `change_card`, `move_card`, `add_comment`, `edit_comment`, `archive_card`) treats a card whose project is archived as not found (`None` → `404`).
- Nothing is written to cards when a project is archived; restoring the project shows them again as they were (parent criterion 7: hidden, nothing deleted).

### Live events
Every write that succeeds — create, change, move, archive, restore (in `board/archive.py`), comment added or edited, feature created or changed — sends `live.board_event(project_id)` with `live.notify(conn, …)` in the same transaction (so it goes out only if the write commits). A move to the same column, or a `PATCH` that changes nothing, sends nothing.

### Comments
- `edit_comment` sets `edited_at = now()` and `updated_at = now()` only when the body differs; an identical body changes nothing.
- Comments come oldest first.

### Latest write wins
The board is online only, like Projects and Clients: each `PATCH` writes the fields it carries, at once, with `updated_at = now()`. Two devices editing the same card → the later request wins **per field**; a title edit on one device and a move on the other both stay. No version check, no `409` for cards.

### Blocked
- `blocked: false` clears `blocked_reason` as well.
- `blocked_reason` sent while the card isn't (and doesn't become) blocked → `Invalid("a reason needs the card to be blocked")`.

## Owned files
`src/server/spaternum/board/data.py`, `board/durations.py` (new), `board/routes.py` (only to map new errors, if any), `board/archive.py`, `src/server/tests/board_test.py` (new), `src/server/tests/board_durations_test.py` (new), this sub-spec (Results section).

## Forbidden files
`board/models.py`, `board/migrations/` (shapes and tables are the contract's — a needed change is reported, not made), `board/mcp.py` and the template ([[02-mcp_spec]]), everything under `src/client/` ([[03-client_spec]]), `main.py`, `config.py`, `live.py`, other modules, the parent spec (the orchestrator updates it at merge).

## Tests, database, ports
- `TEST_DATABASE=spaternum_test_agile_server`. No server process needed (TestClient); if one is run by hand, ports **8710–8719**.
- `board_durations_test.py`: every example above, plus: no moves after creation; a card created in Done (step and total `0d` and stopped); many moves on one day.
- `board_test.py`: order (dated before undated, closest first, overdue first, then oldest total); a feature of another project → 422 on create and on change; All boards leaves out an archived project's cards and its filter on an archived project gives `[]`; a card of an archived project → 404 on get, change, move, comment, archive; restoring the project brings them back unchanged; every write sends one board event with the right project (listen on the `sync` channel in the test, as `live_test.py` does) and a no-op sends none; a failed write (422) sends none; the comment edit rule; blocked rules; two `PATCH`es of different fields both stay.
- Everything else still passes: `uv run --env-file .env pytest`.

## Acceptance criteria (parent's, made testable)
- **4** — `step_days` / `total_days` follow the rules above (durations tests).
- **5** (server half) — lists come in the order above.
- **6** (server half) — a comment can be added and edited; `edited_at` is set only by a real change.
- **7** — archiving a project hides its board (`GET` its cards → 404; All boards leaves them out); no row is deleted or changed (test counts rows and compares them before and after).
- **8** — a card is reachable only through its own project (`list_cards` of project A never returns B's; scoped calls with another `project_id` → `None`).
- **9** (server half) — every change sends a board event for its project.
- **10** — the module's API tests pass.
- **12** (server half) — the feature check; filtering by feature returns only that feature's cards.
- **13** (server half) — All boards lists every active project's cards with `project_name`, filtered by project and feature.

## Error and failure paths
- **Database down mid-request:** the existing `503` handler answers; the transaction rolls back, so no event is sent for a write that didn't happen.
- **Bad input:** `Invalid` → `422` with a plain message; never a `500` for something the caller sent.
- **A project archived between two calls:** the next call on its cards → `404`, not `500`.
- **The projects module raises or is slow:** board calls fail with its error (no partial lists). No caching of project names.
- **A card with no moves row** (should not exist; e.g. inserted by hand): durations count from `created_at` in its current column, and a warning is logged once per request.
- **NOTIFY fails** (payload too long can't happen: the event is ~70 bytes): any error rolls the write back, as for any SQL error.

## What must keep working
The contract's routes and shapes; the Archive page's list and restore for every module; the projects module's own tests (nothing in `projects/` changes).

## Edge cases
- Many cards with the same due date and total → stable order (created, then id).
- A due date far in the past or future → ordered normally; "overdue" is the client's display.
- A feature renamed → cards keep it (by id).
- A card moved through all six columns in one second → one history row per move, durations `0d`.
- Server clock jumps back (NTP): a negative duration is shown as `0`.

## Out of scope
Per-column stats from the history (later, parent spec); deleting anything; WIP limits; changing the API shapes; MCP ([[02-mcp_spec]]); screens ([[03-client_spec]]).

## Choices made overnight
- **Total excludes time in Done** (stopwatch): the parent says both times "stop" at Done and "start again" if it leaves; read as resuming, not jumping.
- **In Done the step shows the last step before Done**: the parent says both "stop when the card reaches Done", so they keep the values they had then.
- **Archiving a project doesn't write to its cards**: the board hides them by asking the projects module which projects are active. The parent says "its board and cards are archived with it"; hiding gives the same result for Mihail (gone from every board, back with the project, nothing deleted) without the projects module calling into the board module or two archived_at values to keep in step. Parent spec wording adjusted to say so.
- **Latest write wins per field**, server time: the board is online only; the parent's `updated_at` rule is how offline modules decide, and here the server applies each request as it arrives.
- **Unblocking clears the reason**; a reason without blocked is refused.
- **Archived time counts** in a restored card's durations: simplest, and archiving is rare.
- **Durations computed on the server**, in whole days, at the moment the list is read; the board on screen refreshes on each event, on reconnect, and when the app comes back to the front ([[03-client_spec]]).

## Results (2026-12-23, track built)
- **Built:** `board/durations.py` (pure `durations(moves, now) -> (step_seconds, total_seconds)` and `whole_days`); in `board/data.py` the stubs filled with their final names — `with_durations` (one query for all listed cards' moves, timed by the database's `now()`), `board_order`, `changed()` (`live.notify` in the write's transaction) — plus the blocked rules; `board/archive.py` `restore` sends the board event. `routes.py` unchanged (no new errors).
- **A day** = 86 400 seconds of elapsed time between UTC instants, not a calendar date: 23:00 → 01:00 is `0d`; time zones and daylight-saving changes don't change the count (tested).
- **Moves are read in insertion order** (`ORDER BY id`), not by `moved_at`, so a clock jump back can't reorder the history; a negative stretch counts as `0`.
- **No-op detection:** a `PATCH` whose fields all equal what is stored (cards and features) writes nothing — `updated_at` unchanged — and sends no event, like an empty `PATCH`.
- **A blank reason** (empty or spaces) counts as no reason, so `{"blocked": true, "blocked_reason": ""}` and a blank reason on an unblocked card are accepted.
- **Scoped calls** compare project ids as text, so MCP may pass a `UUID` or a string.
- **Helper added** (internal, not for MCP): `_check_blocked`; `with_durations` leaves `_total_seconds` on each card for `board_order`, which removes it.
- **Restore of a card whose project is archived** → `False` (`404`), nothing changes (security pass, 2026-12-23; was: cleared `archived_at` while the card stayed hidden). Restoring the project brings the card's board back; the card itself is then restored from the Archive page.
- **Security pass (2026-12-23), `board_security_test.py`:**
  - **Text Postgres can't store** (a NUL character, a lone surrogate) in any title, description, blocked reason, comment, feature name or spec path → `Invalid` (`422` "the title contains a NUL character"), checked in `data.py` so the API and MCP both get it. A lone surrogate in a JSON body is refused by FastAPI's own `422`, which `main.py` now writes with ASCII escapes (it failed to encode → `500`, on every route).
  - **`spec_path` must stay inside the project:** an absolute path (`/x`, `\x`, `C:x`) or any `..` part (`/` or `\` separated) → `422`, on create and change.
  - **Card writes lock the card row** (`SELECT … FOR UPDATE` in `_card_row`, for change, move, archive, add and edit comment): a write waiting behind an archive finds no card (`404`, no event); two moves to the same column at once give one history row.
- **Tests:** `board_durations_test.py` 17, `board_test.py` 22; whole server suite 215 passed.

## Related
[[agile-dashboard_spec]] · [[00-contract_spec]] · [[02-mcp_spec]] · [[03-client_spec]] · [[projects_spec]] · [[2026-10-20-architecture-modular-monolith]] · [[2026-10-20-offline-latest-write-wins]]
