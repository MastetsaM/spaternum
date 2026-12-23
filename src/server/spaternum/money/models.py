"""The shapes of the money API (planning/specs/money/00-contract_spec.md, API). Final: 01 fills the routes and the
client codes against them. Every money value here is in EUR cents (int, never a float)."""

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from spaternum.money.tables import MAX_CENTS, Book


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
