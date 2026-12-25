"""Project rows: list, create, change, archive, and what the shared Archive page needs."""

import re
import unicodedata
import uuid
from uuid import UUID

from psycopg import Connection

COLUMNS = "id, name, description, status, folder, client_id, created_at, updated_at"
CHANGEABLE = ("name", "description", "status", "client_id")


class FolderTaken(Exception):
    """The folder name is empty or already used by a project."""


def folder_name(name: str) -> str:
    """'Tese Ação 2!' → 'tese-acao-2': accents dropped, lower case, other runs become one '-'."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")


def list_projects(conn: Connection) -> list[dict]:
    """Non-archived projects, last updated first."""
    return conn.execute(
        f"SELECT {COLUMNS} FROM projects WHERE archived_at IS NULL ORDER BY updated_at DESC"
    ).fetchall()


def get(conn: Connection, id: UUID) -> dict | None:
    """One project, or None if unknown or archived."""
    return conn.execute(
        f"SELECT {COLUMNS} FROM projects WHERE id = %s AND archived_at IS NULL", (id,)
    ).fetchone()


def ids_by_folder(conn: Connection, folders: list[str]) -> dict[str, UUID]:
    """Folder → id for the non-archived projects among these folders; unknown folders are left out."""
    rows = conn.execute(
        "SELECT folder, id FROM projects WHERE folder = ANY(%s) AND archived_at IS NULL", (list(folders),)
    ).fetchall()
    return {r["folder"]: r["id"] for r in rows}


def names(conn: Connection, ids: list[UUID]) -> dict[UUID, str]:
    """Id → name for these projects, archived ones too; unknown ids are left out."""
    rows = conn.execute("SELECT id, name FROM projects WHERE id = ANY(%s)", (list(ids),)).fetchall()
    return {r["id"]: r["name"] for r in rows}


def create(conn: Connection, name: str, description: str) -> dict:
    folder = folder_name(name)
    if not folder:
        raise FolderTaken(f"'{name}' gives no folder name: use letters or digits")
    row = conn.execute(
        f"INSERT INTO projects (id, name, description, folder) VALUES (%s, %s, %s, %s)"
        f" ON CONFLICT (folder) DO NOTHING RETURNING {COLUMNS}",
        (uuid.uuid4(), name, description, folder),
    ).fetchone()
    if row is None:
        raise FolderTaken(f"folder '{folder}' is already used by a project (maybe an archived one)")
    return row


def change(conn: Connection, id: UUID, fields: dict) -> dict | None:
    """Changes only the fields given (name, description, status, client_id). None if unknown or archived.
    client_id may be None: no client."""
    fields = {k: v for k, v in fields.items() if k in CHANGEABLE and (v is not None or k == "client_id")}
    if not fields:
        return get(conn, id)
    sets = ", ".join(f"{k} = %({k})s" for k in fields)
    return conn.execute(
        f"UPDATE projects SET {sets}, updated_at = now()"
        f" WHERE id = %(id)s AND archived_at IS NULL RETURNING {COLUMNS}",
        {**fields, "id": id},
    ).fetchone()


def archive(conn: Connection, id: UUID) -> bool:
    """False if unknown or already archived."""
    done = conn.execute(
        "UPDATE projects SET archived_at = now() WHERE id = %s AND archived_at IS NULL", (id,)
    )
    return done.rowcount == 1


def list_archived(conn: Connection) -> list[dict]:
    """For the Archive page: one entry per archived project, newest first."""
    rows = conn.execute(
        "SELECT id, name, archived_at FROM projects WHERE archived_at IS NOT NULL"
        " ORDER BY archived_at DESC"
    ).fetchall()
    return [
        {"type": "project", "id": r["id"], "title": r["name"], "archived_at": r["archived_at"], "items": 0}
        for r in rows
    ]


def restore(conn: Connection, id: UUID) -> bool:
    """Back to the grid with its last status; counts as just updated. False if nothing archived."""
    done = conn.execute(
        "UPDATE projects SET archived_at = NULL, updated_at = now()"
        " WHERE id = %s AND archived_at IS NOT NULL",
        (id,),
    )
    return done.rowcount == 1
