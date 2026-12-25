"""The shapes of the money API (planning/specs/money/00-contract_spec.md and 10-contract2_spec.md, API). Final: the
server tracks fill the routes and the client codes against them. Every money value here is in EUR cents (int, never a
float), except an invoice's amount_cents, which is in its own currency."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from spaternum.money.tables import MAX_CENTS, Book, Day, text_postgres_can_store


class Budget(BaseModel):
    category_id: UUID
    book: Book
    name: str
    hidden: bool
    month: str  # "YYYY-MM"
    limit_cents: int | None  # None only in the answer to a PUT that cleared the limit
    used_cents: int  # that month's expenses in that category with a rate
    waiting: int  # that month's expenses in that category still without a rate (not in used_cents)


class BudgetChange(BaseModel):
    # strict: a whole JSON number or null; required, so clearing is an explicit null
    limit_cents: int | None = Field(gt=0, le=MAX_CENTS, strict=True)


class Sums(BaseModel):
    income_cents: int
    expense_cents: int


class CategorySums(Sums):
    category_id: UUID | None  # None = entries without a category


class ClientSums(Sums):
    client_id: UUID


class ProjectSums(Sums):
    project_id: UUID


class BookTotals(BaseModel):
    book: Book
    income_cents: int
    expense_cents: int
    transfer_in_cents: int  # transfers are not in income or expense
    transfer_out_cents: int
    waiting: int  # entries without a rate yet, not in any sum
    by_category: list[CategorySums]
    by_client: list[ClientSums]
    by_project: list[ProjectSums]


class Range(BaseModel):
    """`from` is a Python keyword: the field is from_, its JSON key is "from"."""

    model_config = ConfigDict(populate_by_name=True)

    from_: date | None = Field(alias="from", serialization_alias="from")
    to: date | None = Field(alias="to", serialization_alias="to")


# The ?from=&to= of the totals routes, here because routes.py and yearly.py both use them
From = Annotated[Day | None, Query(alias="from")]
To = Annotated[Day | None, Query()]


def checked_range(from_: date | None, to: date | None) -> None:
    if from_ and to and from_ > to:
        raise HTTPException(422, "from is after to")


class Totals(Range):
    books: list[BookTotals]  # both books unless one was asked for, Business first


class PartyBook(BaseModel):
    book: Book
    income_cents: int
    expense_cents: int
    waiting: int


class PartyTotals(Range):
    id: UUID  # the client's or project's id
    books: list[PartyBook]  # both books, always


class RateStatus(BaseModel):
    latest_day: date | None  # the newest ECB day in the cache
    last_attempt_at: datetime | None
    last_error: str | None
    waiting: int  # entries still without a rate


# ---- Invoices (10-contract2_spec) -------------------------------------------------------------------------------

InvoiceNumber = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Cents = Annotated[int, Field(gt=0, le=MAX_CENTS, strict=True)]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]


class NewInvoice(BaseModel):
    model_config = ConfigDict(extra="forbid")  # a field not listed (paid_on) is refused, not dropped silently

    book: Book
    number: InvoiceNumber  # as in the certified software, e.g. "FT 2026/12"
    client_id: UUID
    amount_cents: Cents
    currency: Currency
    occurred_on: Day  # the invoice's date
    due_on: Day  # on or after occurred_on: checked by the route, which also knows a changed invoice's other date

    _text = model_validator(mode="after")(text_postgres_can_store)


# A field left out of a change. Not None as a plain default: null isn't a value these fields take (422 when sent), and
# a default in the schema would make the generated client type require the field. Read with exclude_unset.
LEFT_OUT = Field(default_factory=lambda: None)


class InvoiceChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    book: Book = LEFT_OUT
    number: InvoiceNumber = LEFT_OUT
    client_id: UUID = LEFT_OUT
    amount_cents: Cents = LEFT_OUT
    currency: Currency = LEFT_OUT
    occurred_on: Day = LEFT_OUT
    due_on: Day = LEFT_OUT

    _text = model_validator(mode="after")(text_postgres_can_store)


class InvoicePaid(BaseModel):
    paid_on: Day


class InvoiceEntry(BaseModel):
    category_id: UUID  # the income entry's category, of the invoice's book


class Invoice(BaseModel):
    """No status: "overdue" depends on today's date where Mihail is, so the client derives it."""

    id: UUID
    book: Book
    number: str
    client_id: UUID
    amount_cents: int  # in `currency`
    currency: str
    occurred_on: date
    due_on: date
    paid_on: date | None  # None = not paid
    pdf_id: UUID | None  # None = no PDF
    entry_id: UUID | None  # the income entry made from it
    entry_archived: bool  # that entry is archived
    eur_cents: int | None  # None = waiting for a rate
    created_at: datetime
    updated_at: datetime


class InvoiceArchived(BaseModel):
    status: Literal["archived"]


class InvoiceTotals(Range):
    book: Book
    paid_count: int  # the counts include invoices still waiting for a rate
    paid_cents: int
    unpaid_count: int
    unpaid_cents: int
    waiting: int  # invoices without a rate yet, missing from the cents
