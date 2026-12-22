"""Live events on the /api/events stream, besides the synced tables' names (projects_spec.md, Live updates).

A table event's data is a bare table name; a live event's data is a JSON object with a "type". Both go out on the
same Postgres channel, `sync`, so the one stream carries them. Missing one is harmless: clients re-check what they
show when the stream reconnects.
"""

import json
from uuid import UUID

from psycopg import Connection
from psycopg_pool import ConnectionPool

MAX_PATHS = 50  # past this, a files event says "all" instead: NOTIFY payloads must stay under 8000 bytes


def files_event(project: UUID | str, paths: list[str]) -> str:
    """A project's files changed (a save in the app, or a push from the PC). Many paths → {"all": true}."""
    if len(paths) > MAX_PATHS or sum(len(p) for p in paths) > 6000:
        return json.dumps({"type": "files", "project": str(project), "all": True})
    return json.dumps({"type": "files", "project": str(project), "paths": sorted(paths)})


def chats_event(project: UUID | str) -> str:
    """The PC's report changed this project's list of running chats."""
    return json.dumps({"type": "chats", "project": str(project)})


def board_event(project: UUID | str) -> str:
    """This project's board changed: a card, a comment or a feature (agile-dashboard_spec.md, Claude access → Live)."""
    return json.dumps({"type": "board", "project": str(project)})


def notify(conn: Connection, payload: str) -> None:
    """Send on the stream; delivered when conn's transaction commits."""
    conn.execute("SELECT pg_notify('sync', %s)", (payload,))


def notify_now(pool: ConnectionPool, payload: str) -> None:
    """Send on the stream from code that has no request connection (a background watcher)."""
    with pool.connection() as conn:
        notify(conn, payload)
