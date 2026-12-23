# A route's transaction commits before its response is sent

Proposed 2026-12-23 (overnight, on `fix/commit-before-response`), for Mihail to accept or reject.

## Decision
- Routes take their database connection as `conn: Conn` (`spaternum/db.py`), never as `Depends(get_conn)`.
- `Conn` is `Annotated[Connection, Depends(get_conn, scope="function")]`. With `scope="function"` FastAPI runs the dependency's exit code **as soon as the route function returns, before the response is sent**. The exit code is psycopg-pool's `with pool.connection()`: commit if the route returned, roll back if it raised, then give the connection back to the pool.
- So the order of one request is: route runs → commit → response is built and sent.
- A failed commit is an exception like any other: `OperationalError` (Postgres gone, connection dropped) becomes the usual 503 `{"detail": "database unavailable"}`; any other database error at commit (e.g. a deferred constraint) becomes a 500. The client is never told "OK" for a write that was rolled back.
- A test (`tests/db_commit_test.py`) fails if any module under `spaternum/` writes `Depends(get_conn` again.

## Why
- A live check on the night of 2026-12-22 found that a GET sent right after a POST's response missed the new board card 30 times out of 30; it showed up 20–70 ms later. FastAPI 0.150's default for a yield dependency (`scope="request"`) runs the exit code — our commit — **after** the response has been sent. A client that writes and then reads could see stale data, and a commit error happened too late to change the answer.
- Live events weren't affected: `pg_notify` is delivered at commit, so they were never early.
- `scope="function"` is FastAPI's own, documented switch for exactly this, needs no new package, and keeps the "one connection per request, commit at the end" pattern every module already uses.

## Alternatives considered
- **Pass `scope="function"` at every `Depends(get_conn, …)`:** same effect, but each new route has to remember it; one forgotten scope brings the bug back silently. A named `Conn` puts the choice in one place.
- **Middleware that commits before the response:** needs to find the request's connection from outside the dependency system and duplicates what FastAPI already offers. More code, more ways to get it wrong.
- **`conn.commit()` at the end of each route:** easy to forget, and it spreads transaction handling over every route.
- **Autocommit connections:** each statement would commit alone; routes that do several writes would lose their all-or-nothing behaviour.

## Consequences
- Easier: a client can read its own write immediately; commit errors reach the client as an error; a file or streamed response (`GET /api/projects/{id}/file`) gives its connection back to the pool before the body is sent instead of holding it during the download.
- Harder: a route parameter with no default must come before parameters with defaults in Python, so `conn: Conn` is written first in routes that have optional query parameters (`list_cards`, `list_all_cards`, `list_archived`, the sync pull).
- A route that returns a `StreamingResponse` and needs the database **while** streaming can't use `Conn` — the connection is already back in the pool. It opens its own, as `/api/events` already does for `LISTEN`.
- Branches that add routes with `Depends(get_conn)` must switch to `conn: Conn` when they merge; the guard test points at each line.
- Code outside routes (the watcher thread, MCP tools, `save_file`, audio upload) uses `with pool.connection()` directly and already commits when that block ends, before it returns — unchanged.

## Related
[[TECH]] · [[CONTEXT]] · [[2026-10-21-database-access-plain-sql]] · [[2026-10-20-server-python-fastapi]]
