"""What the shared Archive page needs from money: archived entries, subscriptions and invoices (types "entry",
"subscription", "invoice"), and restoring one (planning/specs/money/01-server_spec.md and 11-server2_spec.md, "Archive").
Categories are never archived (they are hidden instead)."""

from uuid import UUID

from psycopg import Connection

from spaternum import clients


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


def period_text(months: int) -> str:
    """"every month", "every 3 months", "every year", "every 2 years": as Money's list shows it."""
    count, unit = (months // 12, "year") if months % 12 == 0 else (months, "month")
    return f"every {unit}" if count == 1 else f"every {count} {unit}s"


def subscription_title(row: dict) -> str:
    """"Adobe CC · 12.50 EUR · every month"."""
    return f"{row['name']} · {amount_text(row['amount_cents'])} {row['currency']} · {period_text(row['period_months'])}"


def invoice_title(row: dict, client: str | None) -> str:
    """"FT 2026/12 · Acme · 1200.00 EUR"; a client that isn't found is left out."""
    parts = [row["number"], client, f"{amount_text(row['amount_cents'])} {row['currency']}"]
    return " · ".join(p for p in parts if p)


def _item(type: str, row: dict, title: str) -> dict:
    return {"type": type, "id": row["id"], "title": title, "archived_at": row["archived_at"], "items": 0}


def list_archived(conn: Connection) -> list[dict]:
    """One item per archived entry, subscription and invoice; each type newest first (the Archive page sorts them all)."""
    entries = conn.execute(
        """
        SELECT e.id, e.kind, e.amount_cents, e.currency, e.occurred_on, e.note, e.archived_at,
               c.name AS category_name
        FROM money_entries e
        LEFT JOIN money_categories c ON c.id = e.category_id
        WHERE e.archived_at IS NOT NULL
        ORDER BY e.archived_at DESC
        """
    ).fetchall()
    subscriptions = conn.execute(
        "SELECT id, name, amount_cents, currency, period_months, archived_at FROM money_subscriptions"
        " WHERE archived_at IS NOT NULL ORDER BY archived_at DESC"
    ).fetchall()
    invoices = conn.execute(
        "SELECT id, number, client_id, amount_cents, currency, archived_at FROM money_invoices"
        " WHERE archived_at IS NOT NULL ORDER BY archived_at DESC"
    ).fetchall()
    names = clients.names(conn, [r["client_id"] for r in invoices])
    return [
        *(_item("entry", r, entry_title(r)) for r in entries),
        *(_item("subscription", r, subscription_title(r)) for r in subscriptions),
        *(_item("invoice", r, invoice_title(r, names.get(r["client_id"]))) for r in invoices),
    ]


# Restored = just edited (updated_at = now), so an older pending change from another device can't undo it. The synced
# tables get a new seq, so devices pull the row. An UPDATE also re-runs the rate trigger.
RESTORE = (
    "UPDATE money_entries SET archived_at = NULL, updated_at = now(), seq = nextval('money_entries_seq')",
    "UPDATE money_subscriptions SET archived_at = NULL, updated_at = now(), seq = nextval('money_subscriptions_seq')",
    "UPDATE money_invoices SET archived_at = NULL, updated_at = now()",
)


def restore(conn: Connection, id: UUID) -> bool:
    """Brings an archived entry, subscription or invoice back. False if nothing archived has that id."""
    return any(conn.execute(f"{sql} WHERE id = %s AND archived_at IS NOT NULL", (id,)).rowcount == 1 for sql in RESTORE)
