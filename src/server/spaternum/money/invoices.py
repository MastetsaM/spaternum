"""The /api/money/invoices routes (planning/specs/money/10-contract2_spec.md, API): invoices made in certified
software, tracked here with their client, dates, PDF and the income entry a paid one can become. Online only.

STUBS: every route answers its final shape from SAMPLE and stores nothing. 11-server2_spec fills them."""

import uuid
from datetime import date, datetime, timezone
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from spaternum.money.models import Invoice, InvoiceArchived, InvoiceChange, InvoiceEntry, InvoicePaid, NewInvoice
from spaternum.money.tables import Book

router = APIRouter(prefix="/invoices")

SAMPLE = {
    "id": UUID("00000000-0000-4000-8000-0000000000a1"),
    "book": "business",
    "number": "FT 2026/12",
    "client_id": UUID("00000000-0000-4000-8000-0000000000a2"),
    "amount_cents": 120000,
    "currency": "EUR",
    "occurred_on": date(2026, 12, 1),
    "due_on": date(2026, 12, 31),
    "paid_on": None,
    "pdf_id": None,
    "entry_id": None,
    "entry_archived": False,
    "eur_cents": 120000,
    "created_at": datetime(2026, 12, 1, 10, tzinfo=timezone.utc),
    "updated_at": datetime(2026, 12, 1, 10, tzinfo=timezone.utc),
}


def sample(**fields) -> dict:
    """SAMPLE with these fields; another currency than EUR waits for its rate."""
    invoice = {**SAMPLE, **fields}
    invoice["eur_cents"] = invoice["amount_cents"] if invoice["currency"] == "EUR" else None
    return invoice


def checked_dates(occurred_on: date, due_on: date) -> None:
    if due_on < occurred_on:
        raise HTTPException(422, "due before the invoice's date")


@router.get("", response_model=list[Invoice])
def list_invoices(book: Book):
    """The book's active invoices, newest date first, then by number."""
    return [sample(book=book)]


@router.get("/{id}", response_model=Invoice)
def get_invoice(id: UUID):
    return sample(id=id)


@router.post("", response_model=Invoice, status_code=201)
def create_invoice(new: NewInvoice):
    checked_dates(new.occurred_on, new.due_on)
    return sample(id=uuid.uuid4(), **new.model_dump())


@router.patch("/{id}", response_model=Invoice)
def change_invoice(id: UUID, change: InvoiceChange):
    """Changes only the fields sent."""
    sent = change.model_dump(exclude_unset=True)
    if "occurred_on" in sent and "due_on" in sent:  # the stub knows no stored date to compare a single one with
        checked_dates(sent["occurred_on"], sent["due_on"])
    return sample(id=id, **sent)


@router.post("/{id}/paid", response_model=Invoice)
def mark_paid(id: UUID, paid: InvoicePaid):
    return sample(id=id, paid_on=paid.paid_on)


@router.post("/{id}/unpaid", response_model=Invoice)
def mark_unpaid(id: UUID):
    return sample(id=id)


@router.post("/{id}/entry", response_model=Invoice)
def add_entry(id: UUID, entry: InvoiceEntry):
    """Makes the income entry of a paid invoice."""
    return sample(id=id, paid_on=SAMPLE["due_on"], entry_id=uuid.uuid4())


@router.post("/{id}/archive", response_model=InvoiceArchived)
def archive_invoice(id: UUID):
    return {"status": "archived"}


# The PDF is sent and read as the raw file, so both are described by hand for the schema
PDF = {"content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}


@router.put("/{id}/pdf", response_model=Invoice, openapi_extra={"requestBody": {"required": True, **PDF}})
async def put_pdf(id: UUID, request: Request):
    """Attaches the PDF, or replaces it."""
    async for _ in request.stream():
        pass  # read and dropped: the stub stores nothing
    return sample(id=id, pdf_id=uuid.uuid4())


@router.get("/{id}/pdf", response_class=FileResponse, responses={200: PDF})
def get_pdf(id: UUID):
    raise HTTPException(404, "no PDF")
