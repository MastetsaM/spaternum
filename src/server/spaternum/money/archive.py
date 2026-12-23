"""What the shared Archive page needs from money: archived entries (type "entry"), and restoring one.
Stubs from the contract (planning/specs/money/00-contract_spec.md); 01-server_spec fills them."""

from uuid import UUID

from psycopg import Connection


def list_archived(conn: Connection) -> list[dict]:
    return []


def restore(conn: Connection, id: UUID) -> bool:
    return False
