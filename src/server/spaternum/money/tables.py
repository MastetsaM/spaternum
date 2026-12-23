"""The two synced tables (planning/specs/money/00-contract_spec.md, "Sync models"). Money is stored as integer
cents with a kind, never a sign; the euro value (eur_rate, rate_on, eur_cents) is server-owned.

The models check every rule a push must meet (a bad document answers 422, never 500): the tables have no CHECKs.
01-server_spec adds the reject / on_archive hooks; the fields stay as they are here.
"""

import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BeforeValidator, Field, StringConstraints, model_validator

from spaternum import sync

Book = Literal["business", "personal"]
BOOKS: tuple[str, ...] = Book.__args__

MAX_CENTS = 1_000_000_000_000  # 10 billion in hundredths; well under JavaScript's 2^53


def _day_only(value):
    """Dates only, "YYYY-MM-DD": a datetime string or a number is refused (422), not cut to a date."""
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return value
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    raise ValueError("a date is written YYYY-MM-DD")


Day = Annotated[date, BeforeValidator(_day_only)]


class Category(sync.SyncDoc):
    book: Book
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    hidden: bool = False  # archived category; it is never archived with _deleted


class Entry(sync.SyncDoc):
    book: Book
    kind: Literal["income", "expense", "transfer"]
    to_book: Book | None = None  # transfers only
    occurred_on: Day
    # strict: a whole JSON number only (1.5, 1.0, "5" and true are refused)
    amount_cents: int = Field(gt=0, le=MAX_CENTS, strict=True)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    category_id: UUID | None = None
    note: str = Field("", max_length=2000)
    client_id: UUID | None = None
    project_id: UUID | None = None
    eur_rate: str | None = None  # server-owned; numeric in Postgres, string in JSON ("1.0823")
    rate_on: date | None = None  # server-owned
    eur_cents: int | None = None  # server-owned

    @model_validator(mode="after")
    def kind_rules(self):
        if self.kind == "transfer":
            if self.to_book is None or self.to_book == self.book:
                raise ValueError("a transfer needs to_book, the other book")
            if self.category_id or self.client_id or self.project_id:
                raise ValueError("a transfer has no category, client or project")
        elif self.to_book is not None:
            raise ValueError("only a transfer has to_book")
        return self


CATEGORIES = sync.SyncTable("money_categories", Category)
ENTRIES = sync.SyncTable("money_entries", Entry, server_owned=["eur_rate", "rate_on", "eur_cents"])
