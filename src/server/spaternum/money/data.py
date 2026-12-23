"""Budget and totals queries (planning/specs/money/01-server_spec.md, "Budgets and totals").

Only active entries count (archived_at IS NULL). Sums are of eur_cents (EUR cents, integers); an entry without a rate
yet is counted in `waiting`, never in a sum. Transfers are in neither income nor expense: they show as out in their
book and in in their to_book.
"""

from datetime import date
from uuid import UUID

from psycopg import Connection

from spaternum.money.tables import BOOKS


def month_range(month: str) -> tuple[date, date]:
    """"YYYY-MM" -> (its first day, the first day of the next month): occurred_on >= first and < next."""
    year, number = int(month[:4]), int(month[5:7])
    if not 1 <= number <= 12:
        raise ValueError("a month is YYYY-MM with MM from 01 to 12")
    first = date(year, number, 1)
    after = date(year + 1, 1, 1) if number == 12 else date(year, number + 1, 1)
    return first, after


def dates_sql(from_: date | None, to: date | None) -> tuple[str, dict]:
    """The inclusive date filter on occurred_on, as SQL and its parameters."""
    parts, params = [], {}
    if from_ is not None:
        parts.append("occurred_on >= %(from)s")
        params["from"] = from_
    if to is not None:
        parts.append("occurred_on <= %(to)s")
        params["to"] = to
    return "".join(f" AND {p}" for p in parts), params


def category(conn: Connection, category_id: UUID) -> dict | None:
    return conn.execute(
        "SELECT id, book, name, hidden FROM money_categories WHERE id = %s", (category_id,)
    ).fetchone()


BUDGET_SQL = """
    SELECT c.id AS category_id, c.book, c.name, c.hidden, b.limit_cents,
           coalesce(sum(e.eur_cents), 0)::bigint AS used_cents,
           count(e.id) FILTER (WHERE e.id IS NOT NULL AND e.eur_cents IS NULL) AS waiting
    FROM money_categories c
    JOIN money_budgets b ON b.category_id = c.id
    LEFT JOIN money_entries e
           ON e.category_id = c.id AND e.book = c.book AND e.kind = 'expense' AND e.archived_at IS NULL
          AND e.occurred_on >= %(first)s AND e.occurred_on < %(after)s
    WHERE {where}
    GROUP BY c.id, c.book, c.name, c.hidden, b.limit_cents
    ORDER BY lower(c.name), c.name, c.id
"""


def budgets(conn: Connection, book: str, month: str) -> list[dict]:
    """The book's categories with a limit (hidden ones too), with that month's used expenses and waiting count."""
    first, after = month_range(month)
    rows = conn.execute(
        BUDGET_SQL.format(where="c.book = %(book)s AND b.limit_cents IS NOT NULL"),
        {"book": book, "first": first, "after": after},
    ).fetchall()
    return [{**r, "month": month} for r in rows]


def set_budget(conn: Connection, category_id: UUID, limit_cents: int | None, month: str) -> dict | None:
    """Sets or clears (None) the category's limit; its budget for that month, or None if there's no such category."""
    if category(conn, category_id) is None:
        return None
    conn.execute(
        """
        INSERT INTO money_budgets (category_id, limit_cents, updated_at) VALUES (%s, %s, now())
        ON CONFLICT (category_id) DO UPDATE SET limit_cents = excluded.limit_cents, updated_at = now()
        """,
        (category_id, limit_cents),
    )
    first, after = month_range(month)
    row = conn.execute(
        BUDGET_SQL.format(where="c.id = %(id)s"), {"id": category_id, "first": first, "after": after}
    ).fetchone()
    return {**row, "month": month}


def _sums(rows: list[dict], key: str) -> list[dict]:
    """Rows with an id (or every row for categories), sorted by income + expense descending."""
    out = [
        {key: r["party"], "income_cents": r["income_cents"], "expense_cents": r["expense_cents"]}
        for r in rows
        if key == "category_id" or r["party"] is not None
    ]
    return sorted(out, key=lambda s: (-(s["income_cents"] + s["expense_cents"]), str(s[key])))


SUMS = """
    coalesce(sum(eur_cents) FILTER (WHERE kind = 'income'), 0)::bigint AS income_cents,
    coalesce(sum(eur_cents) FILTER (WHERE kind = 'expense'), 0)::bigint AS expense_cents
"""


def book_totals(conn: Connection, book: str, from_: date | None, to: date | None) -> dict:
    where, params = dates_sql(from_, to)
    params["book"] = book
    active = "archived_at IS NULL" + where
    head = conn.execute(
        f"""
        SELECT {SUMS},
               coalesce(sum(eur_cents) FILTER (WHERE kind = 'transfer' AND book = %(book)s), 0)::bigint
                   AS transfer_out_cents,
               coalesce(sum(eur_cents) FILTER (WHERE kind = 'transfer' AND to_book = %(book)s), 0)::bigint
                   AS transfer_in_cents,
               count(*) FILTER (WHERE eur_cents IS NULL) AS waiting
        FROM money_entries
        WHERE {active} AND (book = %(book)s OR (kind = 'transfer' AND to_book = %(book)s))
        """,
        params,
    ).fetchone()
    # income and expense come only from the book's own entries (a transfer's to_book adds no income)
    own = f"{active} AND book = %(book)s AND kind <> 'transfer'"
    groups = {}
    # a category of the other book counts as none (the push drops it; this guards rows from before that)
    own_category = (
        "CASE WHEN EXISTS (SELECT 1 FROM money_categories c WHERE c.id = category_id AND c.book <> %(book)s)"
        " THEN NULL ELSE category_id END"
    )
    for key, column in (("category_id", own_category), ("client_id", "client_id"), ("project_id", "project_id")):
        rows = conn.execute(
            f"SELECT {column} AS party, {SUMS} FROM money_entries WHERE {own} GROUP BY party", params
        ).fetchall()
        groups[key] = _sums(rows, key)
    return {
        "book": book,
        "income_cents": head["income_cents"],
        "expense_cents": head["expense_cents"],
        "transfer_in_cents": head["transfer_in_cents"],
        "transfer_out_cents": head["transfer_out_cents"],
        "waiting": head["waiting"],
        "by_category": groups["category_id"],
        "by_client": groups["client_id"],
        "by_project": groups["project_id"],
    }


def totals(conn: Connection, book: str | None, from_: date | None, to: date | None) -> dict:
    books = [b for b in BOOKS if book in (None, b)]
    return {"from": from_, "to": to, "books": [book_totals(conn, b, from_, to) for b in books]}


def party_totals(conn: Connection, column: str, id: UUID, from_: date | None, to: date | None) -> dict:
    """One client's or project's income and expense per book (both books always); unknown id = zeros."""
    if column not in ("client_id", "project_id"):
        raise ValueError(column)
    where, params = dates_sql(from_, to)
    params["id"] = id
    rows = conn.execute(
        f"""
        SELECT book, {SUMS}, count(*) FILTER (WHERE eur_cents IS NULL) AS waiting
        FROM money_entries
        WHERE archived_at IS NULL AND kind <> 'transfer' AND {column} = %(id)s{where}
        GROUP BY book
        """,
        params,
    ).fetchall()
    found = {r["book"]: r for r in rows}
    books = [
        {
            "book": b,
            "income_cents": found[b]["income_cents"] if b in found else 0,
            "expense_cents": found[b]["expense_cents"] if b in found else 0,
            "waiting": found[b]["waiting"] if b in found else 0,
        }
        for b in BOOKS
    ]
    return {"id": id, "from": from_, "to": to, "books": books}
