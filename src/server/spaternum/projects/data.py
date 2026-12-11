"""Project rows. Track A fills these in."""

from uuid import UUID

from psycopg import Connection


class FolderTaken(Exception):
    """The folder name is empty or already used by a project."""


def folder_name(name: str) -> str:
    raise NotImplementedError


def list_projects(conn: Connection) -> list[dict]:
    return []


def get(conn: Connection, id: UUID) -> dict | None:
    return None


def create(conn: Connection, name: str, description: str) -> dict:
    raise NotImplementedError


def change(conn: Connection, id: UUID, fields: dict) -> dict | None:
    return None


def archive(conn: Connection, id: UUID) -> bool:
    return False


def list_archived(conn: Connection) -> list[dict]:
    return []


def restore(conn: Connection, id: UUID) -> bool:
    return False
