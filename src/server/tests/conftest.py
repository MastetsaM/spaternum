"""Tests run against a real Postgres: the dev container, database `spaternum_test`.

Run: uv run --env-file .env pytest
Parallel runs (e.g. in git worktrees) each set TEST_DATABASE to a name of their own, since each run wipes its database.
"""

import os
from datetime import datetime, timedelta, timezone
from uuid import UUID

import psycopg
import pytest
from fastapi.testclient import TestClient

from spaternum import migrate, sync

BASE_URL = os.environ["DATABASE_URL"]
TEST_DATABASE = os.environ.get("TEST_DATABASE", "spaternum_test")
TEST_URL = BASE_URL.rsplit("/", 1)[0] + "/" + TEST_DATABASE
os.environ["DATABASE_URL"] = TEST_URL
os.environ["ECB_RATES_BASE"] = ""  # no test anywhere reaches the ECB (money/rates.py)


class Item(sync.SyncDoc):
    text: str
    uploaded_at: datetime | None = None


archived_ids: list[UUID] = []


def later() -> str:
    """An updated_at that beats anything the server stamped so far and that a push may still carry (an hour ahead;
    the server takes up to a day ahead, sync.FUTURE_SLACK)."""
    return sync.iso(datetime.now(timezone.utc) + timedelta(hours=1))


def remember_archive(conn, id, archived_at):
    archived_ids.append(id)


TABLE = sync.SyncTable(
    "test_items", Item, server_owned=["uploaded_at"], on_archive=remember_archive
)

TABLE_SQL = """
CREATE SEQUENCE test_items_seq;
CREATE TABLE test_items (
    id          uuid PRIMARY KEY,
    text        text NOT NULL,
    uploaded_at timestamptz,
    created_at  timestamptz NOT NULL,
    updated_at  timestamptz NOT NULL,
    archived_at timestamptz,
    seq         bigint NOT NULL
);
CREATE TRIGGER test_items_notify AFTER INSERT OR UPDATE ON test_items
    FOR EACH STATEMENT EXECUTE FUNCTION sync_notify();
"""


@pytest.fixture(scope="session", autouse=True)
def database():
    """Fresh test database for the session: core migrations plus the test table."""
    with psycopg.connect(BASE_URL, autocommit=True) as conn:
        exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DATABASE,)
        ).fetchone()
        if not exists:
            conn.execute(f'CREATE DATABASE "{TEST_DATABASE}"')
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
    migrate.run(TEST_URL)
    with psycopg.connect(TEST_URL) as conn:
        conn.execute(TABLE_SQL)


@pytest.fixture
def db():
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE test_items")
        archived_ids.clear()
        yield conn


@pytest.fixture
def app():
    from spaternum.main import create_app

    return create_app((sync.router(TABLE),))


@pytest.fixture
def client(app, db):
    token = os.environ["API_TOKEN"]
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as c:
        yield c
