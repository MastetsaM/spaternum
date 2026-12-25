"""Invoice totals and the year's CSV files (planning/specs/money/11-server2_spec.md, "Totals and CSV").

An invoice is never added to income: only its income entry is, so nothing counts twice. The summary file is built from
the same functions as the totals routes, so the file and the screen always agree.
"""

import csv
import io
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response
from psycopg import Connection

from spaternum import clients, projects
from spaternum.db import Conn
from spaternum.money import data
from spaternum.money.models import From, InvoiceTotals, To, checked_range
from spaternum.money.tables import Book

router = APIRouter()

CsvFile = Literal["summary", "entries", "invoices"]
Year = Annotated[int, Query(ge=1, le=9999)]

HEADERS: dict[str, str] = {
    "summary": "Part;Name;Income EUR;Expenses EUR;Net EUR;Amount EUR;Count",
    "entries": "Date;Kind;Category;Amount;Currency;Rate;Rate date;Amount EUR;Client;Project;Note",
    "invoices": "Number;Client;Date;Due;Paid on;Amount;Currency;Rate;Rate date;Amount EUR;PDF",
}


# ---- Invoice totals ---------------------------------------------------------------------------------------------


def book_invoice_totals(conn: Connection, book: str, from_: date | None, to: date | None) -> dict:
    """The book's active invoices by their own date. The counts include the ones waiting for a rate, the cents don't."""
    where, params = data.dates_sql(from_, to)
    row = conn.execute(
        f"""
        SELECT count(*) FILTER (WHERE paid_on IS NOT NULL) AS paid_count,
               coalesce(sum(eur_cents) FILTER (WHERE paid_on IS NOT NULL), 0)::bigint AS paid_cents,
               count(*) FILTER (WHERE paid_on IS NULL) AS unpaid_count,
               coalesce(sum(eur_cents) FILTER (WHERE paid_on IS NULL), 0)::bigint AS unpaid_cents,
               count(*) FILTER (WHERE eur_cents IS NULL) AS waiting
        FROM money_invoices
        WHERE archived_at IS NULL AND book = %(book)s{where}
        """,
        {**params, "book": book},
    ).fetchone()
    return {"book": book, "from": from_, "to": to, **row}


@router.get("/totals/invoices", response_model=InvoiceTotals)
def invoice_totals(conn: Conn, book: Book, from_: From = None, to: To = None):
    """The book's invoices dated in the range (both dates optional, inclusive), paid and unpaid, in EUR."""
    checked_range(from_, to)
    return book_invoice_totals(conn, book, from_, to)


# ---- CSV cells --------------------------------------------------------------------------------------------------


def amount_cell(cents: int | None) -> str:
    """Integer cents with a decimal comma: -1250 -> "-12,50"; None (no rate yet) -> ""."""
    if cents is None:
        return ""
    whole, rest = divmod(abs(cents), 100)
    return f"{'-' if cents < 0 else ''}{whole},{rest:02d}"


def rate_cell(rate: Decimal | None) -> str:
    return "" if rate is None else format(rate, "f").replace(".", ",")


def date_cell(day: date | None) -> str:
    return "" if day is None else day.isoformat()


def text_cell(text: str | None) -> str:
    """Typed text. A ' in front of what a spreadsheet would run as a formula: the file may go to the accountant."""
    text = text or ""
    return f"'{text}" if text.startswith(("=", "+", "-", "@", "\t", "\r")) else text


def euro_cells(row: dict) -> list[str]:
    """Rate, rate date and euro amount; all empty while it waits for a rate."""
    return [rate_cell(row["eur_rate"]), date_cell(row["rate_on"]), amount_cell(row["eur_cents"])]


def csv_bytes(file: str, rows: list[list]) -> bytes:
    """`;` between cells, \\r\\n, and UTF-8 with a BOM, so Excel reads the accents."""
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(HEADERS[file].split(";"))
    writer.writerows(rows)
    return ("\ufeff" + out.getvalue()).encode("utf-8")


# ---- The three files --------------------------------------------------------------------------------------------


def entry_rows(conn: Connection, book: str, first: date, last: date) -> list[list]:
    rows = conn.execute(
        """
        SELECT e.*, c.name AS category_name
        FROM money_entries e
        LEFT JOIN money_categories c ON c.id = e.category_id AND c.book = e.book
        WHERE e.archived_at IS NULL AND e.occurred_on BETWEEN %(first)s AND %(last)s
          AND (e.book = %(book)s OR (e.kind = 'transfer' AND e.to_book = %(book)s))
        ORDER BY e.occurred_on, e.created_at, e.id
        """,
        {"book": book, "first": first, "last": last},
    ).fetchall()
    client_names = clients.names(conn, [r["client_id"] for r in rows if r["client_id"]])
    project_names = projects.names(conn, [r["project_id"] for r in rows if r["project_id"]])

    def kind(row: dict) -> str:
        if row["kind"] == "transfer":
            return "Transfer out" if row["book"] == book else "Transfer in"
        return row["kind"].capitalize()

    return [
        [
            date_cell(r["occurred_on"]),
            kind(r),
            text_cell(r["category_name"]),
            amount_cell(r["amount_cents"]),
            r["currency"],
            *euro_cells(r),
            text_cell(client_names.get(r["client_id"])),
            text_cell(project_names.get(r["project_id"])),
            text_cell(r["note"]),
        ]
        for r in rows
    ]


def invoice_rows(conn: Connection, book: str, first: date, last: date) -> list[list]:
    rows = conn.execute(
        """
        SELECT * FROM money_invoices
        WHERE archived_at IS NULL AND book = %s AND occurred_on BETWEEN %s AND %s
        ORDER BY occurred_on, lower(number)
        """,
        (book, first, last),
    ).fetchall()
    client_names = clients.names(conn, [r["client_id"] for r in rows])
    return [
        [
            text_cell(r["number"]),
            text_cell(client_names.get(r["client_id"])),
            date_cell(r["occurred_on"]),
            date_cell(r["due_on"]),
            date_cell(r["paid_on"]),
            amount_cell(r["amount_cents"]),
            r["currency"],
            *euro_cells(r),
            "yes" if r["pdf_id"] else "no",
        ]
        for r in rows
    ]


def category_rows(conn: Connection, sums: list[dict]) -> list[list]:
    """One row per category, by name; then the ones not known here yet, and "No category" last (as on the screen)."""
    found = conn.execute(
        "SELECT id, name, hidden FROM money_categories WHERE id = ANY(%s)", ([s["category_id"] for s in sums],)
    ).fetchall()
    labels = {r["id"]: r["name"] + (" (archived)" if r["hidden"] else "") for r in found}

    def order(s: dict) -> tuple:
        id = s["category_id"]
        return (id is None, id not in labels, labels.get(id, "").lower(), str(id))

    return [
        [
            "Category",
            "No category" if s["category_id"] is None else text_cell(labels.get(s["category_id"], "Unknown category")),
            *income_cells(s),
            "",
            "",
        ]
        for s in sorted(sums, key=order)
    ]


def income_cells(sums: dict) -> list[str]:
    income, expense = sums["income_cents"], sums["expense_cents"]
    return [amount_cell(income), amount_cell(expense), amount_cell(income - expense)]


def summary_rows(conn: Connection, book: str, first: date, last: date) -> list[list]:
    entries = data.book_totals(conn, book, first, last)
    invoices = book_invoice_totals(conn, book, first, last)

    def amount(part: str, name: str, cents: int | None, count: int | str = "") -> list:
        return [part, name, "", "", "", amount_cell(cents), count]

    rows = [
        ["Total", "", *income_cells(entries), "", ""],
        *category_rows(conn, entries["by_category"]),
        amount("Transfers", "In", entries["transfer_in_cents"]),
        amount("Transfers", "Out", entries["transfer_out_cents"]),
        amount("Invoices", "Paid", invoices["paid_cents"], invoices["paid_count"]),
        amount("Invoices", "Unpaid", invoices["unpaid_cents"], invoices["unpaid_count"]),
    ]
    for name, waiting in (("Entries", entries["waiting"]), ("Invoices", invoices["waiting"])):
        if waiting:
            rows.append(amount("Not counted", name, None, waiting))
    return rows


ROWS = {"summary": summary_rows, "entries": entry_rows, "invoices": invoice_rows}


class CsvResponse(Response):
    media_type = "text/csv"  # Starlette adds "; charset=utf-8"


@router.get(
    "/csv",
    response_class=CsvResponse,
    responses={200: {"content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}}}},
)
def csv_file(conn: Conn, file: CsvFile, book: Book, year: Year):
    """One of the year's files for a book: the summary, the entries or the invoices behind it."""
    return CsvResponse(csv_bytes(file, ROWS[file](conn, book, date(year, 1, 1), date(year, 12, 31))))
