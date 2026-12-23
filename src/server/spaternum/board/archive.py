"""What the shared Archive page needs from the board: archived cards, and restoring one (archive_spec.md).
Spec: planning/specs/agile-dashboard/00-contract_spec.md, Archive hooks."""

from uuid import UUID

from psycopg import Connection

from spaternum import live, projects


def list_archived(conn: Connection) -> list[dict]:
    """One entry per archived card whose project is active, newest first. The project's name goes in the title,
    "Fix login (Kinodylo Whop)", so the Archive page needs no new field. Cards of an archived project are left out:
    restoring the project brings them back."""
    names = {p["id"]: p["name"] for p in projects.list_projects(conn)}
    if not names:
        return []
    rows = conn.execute(
        "SELECT id, project_id, title, archived_at FROM board_cards"
        " WHERE archived_at IS NOT NULL AND project_id = ANY(%s) ORDER BY archived_at DESC",
        (list(names),),
    ).fetchall()
    return [
        {
            "type": "card",
            "id": r["id"],
            "title": f"{r['title']} ({names[r['project_id']]})",
            "archived_at": r["archived_at"],
            "items": 0,
        }
        for r in rows
    ]


def restore(conn: Connection, id: UUID) -> bool:
    """Back on its board, in the column it was in; counts as just updated. False (→ 404) if nothing archived has
    this id, or its project is archived or gone (the card isn't listed then either: restoring the project brings it
    back). Sends its project's board event in the same transaction (01-server_spec, Live events)."""
    row = conn.execute(
        "SELECT project_id FROM board_cards WHERE id = %s AND archived_at IS NOT NULL FOR UPDATE", (id,)
    ).fetchone()
    if row is None or projects.get(conn, row["project_id"]) is None:
        return False
    conn.execute("UPDATE board_cards SET archived_at = NULL, updated_at = now() WHERE id = %s", (id,))
    live.notify(conn, live.board_event(row["project_id"]))
    return True
