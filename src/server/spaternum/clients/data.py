"""Client rows: list, create, change, archive, and what the shared Archive page needs."""

import uuid
from uuid import UUID

from psycopg import Connection

COLUMNS = "id, name, notes, created_at, updated_at, archived_at"
CHANGEABLE = ("name", "notes")


def list_clients(conn: Connection) -> list[dict]:
    """Non-archived clients, by name."""
    return conn.execute(f"SELECT {COLUMNS} FROM clients WHERE archived_at IS NULL ORDER BY lower(name)").fetchall()


def get(conn: Connection, id: UUID) -> dict | None:
    """One client, or None if unknown or archived."""
    return conn.execute(f"SELECT {COLUMNS} FROM clients WHERE id = %s AND archived_at IS NULL", (id,)).fetchone()


def find(conn: Connection, id: UUID) -> dict | None:
    """One client, archived ones too (a project names its archived client), or None if unknown."""
    return conn.execute(f"SELECT {COLUMNS} FROM clients WHERE id = %s", (id,)).fetchone()


def names(conn: Connection, ids: list[UUID]) -> dict[UUID, str]:
    """Id → name for these clients, archived ones too; unknown ids are left out."""
    rows = conn.execute("SELECT id, name FROM clients WHERE id = ANY(%s)", (list(ids),)).fetchall()
    return {r["id"]: r["name"] for r in rows}


def create(conn: Connection, name: str, notes: str) -> dict:
    return conn.execute(
        f"INSERT INTO clients (id, name, notes) VALUES (%s, %s, %s) RETURNING {COLUMNS}", (uuid.uuid4(), name, notes)
    ).fetchone()


def change(conn: Connection, id: UUID, fields: dict) -> dict | None:
    """Changes only the fields given (name, notes). None if unknown or archived."""
    fields = {k: v for k, v in fields.items() if k in CHANGEABLE and v is not None}
    if not fields:
        return get(conn, id)
    sets = ", ".join(f"{k} = %({k})s" for k in fields)
    return conn.execute(
        f"UPDATE clients SET {sets}, updated_at = now() WHERE id = %(id)s AND archived_at IS NULL RETURNING {COLUMNS}",
        {**fields, "id": id},
    ).fetchone()


def archive(conn: Connection, id: UUID) -> bool:
    """False if unknown or already archived. Its projects keep the link: restoring brings it back."""
    done = conn.execute("UPDATE clients SET archived_at = now() WHERE id = %s AND archived_at IS NULL", (id,))
    return done.rowcount == 1


def list_archived(conn: Connection) -> list[dict]:
    """For the Archive page: one entry per archived client, newest first."""
    rows = conn.execute(
        "SELECT id, name, archived_at FROM clients WHERE archived_at IS NOT NULL ORDER BY archived_at DESC"
    ).fetchall()
    return [{"type": "client", "id": r["id"], "title": r["name"], "archived_at": r["archived_at"], "items": 0} for r in rows]


def restore(conn: Connection, id: UUID) -> bool:
    done = conn.execute(
        "UPDATE clients SET archived_at = NULL, updated_at = now() WHERE id = %s AND archived_at IS NOT NULL", (id,)
    )
    return done.rowcount == 1
