"""Connection pool. Opened at start without waiting, so the server runs even if Postgres is down."""

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request
from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

TIMEOUT = 5  # seconds to wait for a connection before answering 503


def open_pool(database_url: str) -> ConnectionPool:
    pool = ConnectionPool(
        database_url,
        min_size=1,
        max_size=10,
        kwargs={"row_factory": dict_row},
        check=ConnectionPool.check_connection,  # drop dead connections after a Postgres restart
        open=False,
    )
    pool.open(wait=False)
    return pool


def get_conn(request: Request) -> Iterator[Connection]:
    """One connection per request: committed when the route returns, rolled back if it raises. Routes take it as
    `Conn`, never as a plain Depends(get_conn) (see Conn)."""
    with request.app.state.pool.connection(timeout=TIMEOUT) as conn:
        yield conn


# scope="function": the commit runs right after the route returns, before the response is sent. FastAPI's default
# for a yield dependency ("request") runs it after the response, so a client could read before the write was
# committed, and a failed commit could no longer change the answer. Now a commit error reaches the exception
# handlers (OperationalError -> 503 "database unavailable"). A streamed or file response gets the connection back
# into the pool before the body is sent. planning/decisions/2026-12-23-commit-before-response.md
Conn = Annotated[Connection, Depends(get_conn, scope="function")]
