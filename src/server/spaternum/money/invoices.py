"""The /api/money/invoices routes (planning/specs/money/11-server2_spec.md, "Invoices" and "PDF"): invoices made in
certified software, tracked here with their client, dates, PDF and the income entry a paid one can become. Online only.

An archived invoice is 404 on every route here: only the Archive page lists and restores it (archive.py). Every change
locks the row first, so two devices can't both pass the same check. The PDF files are written by pdf.py."""

import errno
import logging
import uuid
from datetime import date
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from psycopg import Connection
from psycopg.errors import DeadlockDetected, UniqueViolation
from psycopg_pool import ConnectionPool
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from spaternum import clients, db
from spaternum.db import Conn
from spaternum.money import data, pdf
from spaternum.money.models import Invoice, InvoiceArchived, InvoiceChange, InvoiceEntry, InvoicePaid, NewInvoice
from spaternum.money.tables import Book

log = logging.getLogger("spaternum.money")

router = APIRouter(prefix="/invoices")

SELECT = """
    SELECT i.*, e.archived_at IS NOT NULL AS entry_archived
    FROM money_invoices i
    LEFT JOIN money_entries e ON e.id = i.entry_id
    WHERE i.archived_at IS NULL
"""


def find(conn: Connection, id: UUID) -> dict:
    row = conn.execute(f"{SELECT} AND i.id = %s", (id,)).fetchone()
    if row is None:
        raise HTTPException(404, "no such invoice")
    return row


def locked(conn: Connection, id: UUID) -> dict:
    """The invoice, its row locked until the request's commit. Read after the lock, so it shows what a request that
    held the lock before this one wrote."""
    conn.execute("SELECT 1 FROM money_invoices WHERE id = %s FOR UPDATE", (id,))
    return find(conn, id)


def update(conn: Connection, id: UUID, fields: dict) -> dict:
    """Sets these columns (names from this file or InvoiceChange, never free text) and answers the invoice."""
    sets = ", ".join(f"{name} = %({name})s" for name in fields)
    conn.execute(f"UPDATE money_invoices SET {sets}, updated_at = now() WHERE id = %(id)s", {**fields, "id": id})
    return find(conn, id)


def checked_dates(occurred_on: date, due_on: date) -> None:
    if due_on < occurred_on:
        raise HTTPException(422, "due before the invoice's date")


def checked_client(conn: Connection, client_id: UUID) -> None:
    if clients.get(conn, client_id) is None:
        raise HTTPException(422, "no such client")


def number_taken(conn: Connection, number: str) -> HTTPException:
    """The answer when the unique index refused a number (it decides, also between two requests at once)."""
    row = conn.execute(
        "SELECT number, archived_at FROM money_invoices WHERE lower(number) = lower(%s)", (number,)
    ).fetchone()
    if row and row["archived_at"]:
        return HTTPException(409, f"Invoice {row['number']} is in the archive. Restore it from the Archive page.")
    return HTTPException(409, f"Invoice {row['number'] if row else number} already exists")


@router.get("", response_model=list[Invoice])
def list_invoices(conn: Conn, book: Book):
    """The book's active invoices, newest date first, then by number."""
    return conn.execute(
        f"{SELECT} AND i.book = %s ORDER BY i.occurred_on DESC, lower(i.number)", (book,)
    ).fetchall()


@router.get("/{id}", response_model=Invoice)
def get_invoice(id: UUID, conn: Conn):
    return find(conn, id)


@router.post("", response_model=Invoice, status_code=201)
def create_invoice(new: NewInvoice, conn: Conn):
    checked_dates(new.occurred_on, new.due_on)
    checked_client(conn, new.client_id)
    id = uuid.uuid4()
    try:
        with conn.transaction():  # a savepoint: after a refused number the connection still answers number_taken
            conn.execute(
                "INSERT INTO money_invoices (id, book, number, client_id, amount_cents, currency, occurred_on, due_on)"
                " VALUES (%(id)s, %(book)s, %(number)s, %(client_id)s, %(amount_cents)s, %(currency)s,"
                " %(occurred_on)s, %(due_on)s)",
                {**new.model_dump(), "id": id},
            )
    except UniqueViolation:
        raise number_taken(conn, new.number) from None
    log.info("invoice %s: created", id)
    return find(conn, id)


@router.patch("/{id}", response_model=Invoice)
def change_invoice(id: UUID, change: InvoiceChange, conn: Conn):
    """Changes only the fields sent. Its income entry, if it has one, stays as it is."""
    before = locked(conn, id)
    sent = change.model_dump(exclude_unset=True)
    if not sent:
        return before
    after = {**before, **sent}
    checked_dates(after["occurred_on"], after["due_on"])
    if after["client_id"] != before["client_id"]:  # a client archived since can stay, but not be chosen
        checked_client(conn, after["client_id"])
    try:
        with conn.transaction():
            invoice = update(conn, id, sent)
    except (UniqueViolation, DeadlockDetected):  # deadlock: two invoices swapping numbers at the same moment
        raise number_taken(conn, after["number"]) from None
    log.info("invoice %s: changed %s", id, ", ".join(sent))
    return invoice


@router.post("/{id}/paid", response_model=Invoice)
def mark_paid(id: UUID, paid: InvoicePaid, conn: Conn):
    invoice = locked(conn, id)
    if invoice["paid_on"]:
        raise HTTPException(409, f"Already paid on {invoice['paid_on']}")
    return update(conn, id, {"paid_on": paid.paid_on})


@router.post("/{id}/unpaid", response_model=Invoice)
def mark_unpaid(id: UUID, conn: Conn):
    """Takes the paid mark back. The link to an archived income entry stays: an invoice gets one entry, ever."""
    invoice = locked(conn, id)
    if not invoice["paid_on"]:
        raise HTTPException(409, "It isn't paid")
    if invoice["entry_id"] and not invoice["entry_archived"]:
        raise HTTPException(409, "Archive its income entry first")
    return update(conn, id, {"paid_on": None})


@router.post("/{id}/entry", response_model=Invoice)
def add_entry(id: UUID, entry: InvoiceEntry, conn: Conn):
    """Makes the income entry of a paid invoice, once. The entry gets its rate from the trigger and syncs to devices."""
    invoice = locked(conn, id)
    if not invoice["paid_on"]:
        raise HTTPException(409, "It isn't paid")
    if invoice["entry_id"]:
        if invoice["entry_archived"]:
            raise HTTPException(409, "Its income entry is archived. Restore it from the Archive page.")
        raise HTTPException(409, "It already has an income entry")
    category = data.category(conn, entry.category_id)
    if category is None or category["hidden"] or category["book"] != invoice["book"]:
        raise HTTPException(422, "no such category in this book")
    entry_id = uuid.uuid4()
    conn.execute(
        """
        INSERT INTO money_entries (id, book, kind, occurred_on, amount_cents, currency, category_id, note, client_id,
                                   created_at, updated_at, seq)
        VALUES (%(entry_id)s, %(book)s, 'income', %(paid_on)s, %(amount_cents)s, %(currency)s, %(category_id)s,
                %(note)s, %(client_id)s, now(), now(), nextval('money_entries_seq'))
        """,
        {
            **invoice,
            "entry_id": entry_id,
            "category_id": entry.category_id,
            "note": f"Invoice {invoice['number']}",
        },
    )
    log.info("invoice %s: income entry %s", id, entry_id)
    return update(conn, id, {"entry_id": entry_id})


@router.post("/{id}/archive", response_model=InvoiceArchived)
def archive_invoice(id: UUID, conn: Conn):
    done = conn.execute("UPDATE money_invoices SET archived_at = now() WHERE id = %s AND archived_at IS NULL", (id,))
    if done.rowcount == 0:
        raise HTTPException(404, "no such invoice")
    log.info("invoice %s: archived", id)
    return {"status": "archived"}


# ---- The PDF ----------------------------------------------------------------------------------------------------

# Sent and read as the raw file, so both are described by hand for the schema
PDF = {"content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}
TOO_LARGE = f"The PDF is over {pdf.MAX_BYTES // 1024 // 1024} MB"


def read(pool: ConnectionPool, id: UUID) -> dict:
    with pool.connection(timeout=db.TIMEOUT) as conn:
        return find(conn, id)


def attach(pool: ConnectionPool, id: UUID, pdf_id: UUID) -> dict:
    with pool.connection(timeout=db.TIMEOUT) as conn:
        locked(conn, id)  # 404 if it was archived during the upload
        return update(conn, id, {"pdf_id": pdf_id})


@router.put("/{id}/pdf", response_model=Invoice, openapi_extra={"requestBody": {"required": True, **PDF}})
async def put_pdf(id: UUID, request: Request):
    """Attaches the PDF, or replaces it. The row changes only once the whole file is on disk, so an upload that fails
    leaves the earlier PDF in place. No connection is held while the file comes in."""
    pool = request.app.state.pool
    await run_in_threadpool(read, pool, id)
    length = request.headers.get("content-length", "")
    if length.isdecimal() and int(length) > pdf.MAX_BYTES:
        raise HTTPException(413, TOO_LARGE)
    pdf_id = uuid.uuid4()
    target = pdf.path(request.app.state.settings.data_dir, pdf_id)
    try:
        size = await pdf.save(request.stream(), target)
    except pdf.TooLarge:
        raise HTTPException(413, TOO_LARGE) from None
    except pdf.NotAPdf:
        raise HTTPException(422, "This file isn't a PDF") from None
    except ClientDisconnect:
        log.warning("invoice %s: PDF upload cut off", id)
        raise HTTPException(400, "upload cut off") from None  # nobody reads it; it keeps a crash out of the log
    except OSError as e:
        if e.errno == errno.ENOSPC:
            log.error("invoice %s: PDF upload failed, disk full", id)
            raise HTTPException(507, "server disk full") from None
        raise
    try:
        invoice = await run_in_threadpool(attach, pool, id, pdf_id)
    except HTTPException:
        target.unlink(missing_ok=True)  # never attached
        raise
    # Any other error (database down) leaves the file: the commit may have gone through before the connection broke
    log.info("invoice %s: PDF %s, %d bytes", id, pdf_id, size)
    return invoice


@router.get("/{id}/pdf", response_class=FileResponse, responses={200: PDF})
def get_pdf(id: UUID, conn: Conn, request: Request):
    pdf_id = find(conn, id)["pdf_id"]
    if pdf_id is None:
        raise HTTPException(404, "no PDF")
    file = pdf.path(request.app.state.settings.data_dir, pdf_id)
    if not file.is_file():
        log.error("invoice %s: its PDF %s is missing on disk", id, file)
        raise HTTPException(404, "The PDF is missing on the server")
    return FileResponse(file, media_type="application/pdf")
