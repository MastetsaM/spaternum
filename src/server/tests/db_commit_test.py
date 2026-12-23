"""A route's transaction commits before its response is sent (planning/decisions/2026-12-23-commit-before-response.md).

Found live: a GET sent right after a POST's response could miss the write for 20-70 ms, because the commit ran in
the dependency's teardown after the response went out. A commit that fails after that point can't be reported.
"""

import os
from pathlib import Path

import psycopg
import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient

from conftest import TABLE, TEST_URL
from spaternum import db, sync


@pytest.fixture(autouse=True)
def empty():
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE clients, projects")


class SeeAtResponseStart:
    """ASGI wrapper: when the response starts, look from a second connection whether the client was saved.
    This is the moment the client gets its answer and may send the next request."""

    def __init__(self, app):
        self.app = app
        self.seen: list[int] = []

    async def __call__(self, scope, receive, send):
        async def checking_send(message):
            if message["type"] == "http.response.start" and scope["path"] == "/api/clients":
                with psycopg.connect(TEST_URL) as other:
                    self.seen.append(other.execute("SELECT count(*) AS n FROM clients").fetchone()[0])
            await send(message)

        await self.app(scope, receive, checking_send)


def test_write_is_committed_when_the_response_starts(app, db):
    wrapped = SeeAtResponseStart(app)
    token = os.environ["API_TOKEN"]
    with TestClient(wrapped, headers={"Authorization": f"Bearer {token}"}) as c:
        response = c.post("/api/clients", json={"name": "Acme"})
    assert response.status_code == 201, response.text
    assert wrapped.seen == [1]  # 0 means the commit ran after the client was told "created"


commit_fails = APIRouter()


@commit_fails.post("/commit-fails")
def lose_the_connection_before_commit(conn: db.Conn):
    conn.execute("INSERT INTO clients (id, name) VALUES (gen_random_uuid(), 'lost')")
    with psycopg.connect(TEST_URL, autocommit=True) as other:  # Postgres goes away between the write and the commit
        other.execute("SELECT pg_terminate_backend(%s, 5000)", (conn.info.backend_pid,))
    return {"status": "ok"}


def test_a_failed_commit_is_an_error_response_not_ok(db):
    from spaternum.main import create_app

    token = os.environ["API_TOKEN"]
    with TestClient(create_app((sync.router(TABLE), commit_fails)), headers={"Authorization": f"Bearer {token}"}) as c:
        response = c.post("/api/commit-fails")
        assert response.status_code == 503 and response.json() == {"detail": "database unavailable"}
        assert c.get("/api/clients").json() == []  # nothing saved, and the pool gave the next request a live connection


def test_every_route_commits_before_its_response():
    """Routes take db.Conn. A plain Depends(get_conn) would commit after its response again. Read from the source:
    FastAPI 0.150 builds included routes lazily, so walking app.routes would need its private classes."""
    package = Path(db.__file__).parent
    late = [
        f"{path.relative_to(package)}:{n}"
        for path in package.rglob("*.py")
        for n, line in enumerate(path.read_text().splitlines(), 1)
        if "Depends(get_conn" in line and path.name != "db.py"
    ]
    assert late == [], "use db.Conn instead"
