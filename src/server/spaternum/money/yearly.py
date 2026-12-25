"""Invoice totals and the CSV files for the year (planning/specs/money/10-contract2_spec.md, API).

STUBS: zeros, and a CSV with only its header line. 11-server2_spec fills them."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response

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


class CsvResponse(Response):
    media_type = "text/csv"  # Starlette adds "; charset=utf-8"


@router.get("/totals/invoices", response_model=InvoiceTotals)
def invoice_totals(book: Book, from_: From = None, to: To = None):
    """The book's invoices dated in the range (both dates optional, inclusive), paid and unpaid, in EUR."""
    checked_range(from_, to)
    return {
        "book": book,
        "from": from_,
        "to": to,
        "paid_count": 0,
        "paid_cents": 0,
        "unpaid_count": 0,
        "unpaid_cents": 0,
        "waiting": 0,
    }


@router.get(
    "/csv",
    response_class=CsvResponse,
    responses={200: {"content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}}}},
)
def csv_file(file: CsvFile, book: Book, year: Year):
    """One of the year's files for a book. UTF-8 with a BOM, so Excel reads the accents."""
    return CsvResponse(("\ufeff" + HEADERS[file] + "\r\n").encode("utf-8"))
