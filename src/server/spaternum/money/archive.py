"""What the shared Archive page needs from money: archived entries (type "entry"), and restoring one
(planning/specs/money/01-server_spec.md, "Archive"). Categories are never archived (they are hidden instead)."""

from uuid import UUID

from psycopg import Connection


def amount_text(cents: int) -> str:
    """Hundredths as an amount with two decimals and a dot: 1250 -> "12.50"."""
    return f"{cents // 100}.{cents % 100:02d}"


def entry_title(row: dict) -> str:
    """"<amount> <currency> · <category name or Transfer> · <YYYY-MM-DD>", plus " · <note's first line>"."""
    if row["kind"] == "transfer":
        label = "Transfer"
    else:
        label = row["category_name"] or "No category"
    parts = [f"{amount_text(row['amount_cents'])} {row['currency']}", label, row["occurred_on"].isoformat()]
    lines = row["note"].strip().splitlines()
    first = lines[0].strip() if lines else ""
    if first:
        parts.append(first)
    return " · ".join(parts)


def list_archived(conn: Connection) -> list[dict]:
    """One item per archived entry, newest first."""
    rows = conn.execute(
        """
        SELECT e.id, e.kind, e.amount_cents, e.currency, e.occurred_on, e.note, e.archived_at,
               c.name AS category_name
        FROM money_entries e
        LEFT JOIN money_categories c ON c.id = e.category_id
        WHERE e.archived_at IS NOT NULL
        ORDER BY e.archived_at DESC
        """
    ).fetchall()
    return [
        {"type": "entry", "id": r["id"], "title": entry_title(r), "archived_at": r["archived_at"], "items": 0}
        for r in rows
    ]


def restore(conn: Connection, id: UUID) -> bool:
    """Brings an archived entry back. It counts as just edited (updated_at = now), so an older pending change from
    another device can't undo the restore. False if nothing archived has that id."""
    row = conn.execute(
        """
        UPDATE money_entries SET archived_at = NULL, updated_at = now(), seq = nextval('money_entries_seq')
        WHERE id = %s AND archived_at IS NOT NULL
        RETURNING id
        """,
        (id,),
    ).fetchone()
    return row is not None
