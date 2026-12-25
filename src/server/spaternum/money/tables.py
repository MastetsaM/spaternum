"""The three synced tables (planning/specs/money/00-contract_spec.md and 10-contract2_spec.md, "Sync model"). Money is stored as integer
cents with a kind, never a sign; the euro value (eur_rate, rate_on, eur_cents) is server-owned.

The models check every rule a push must meet (a bad document answers 422, never 500): the tables have no CHECKs.
The reject / on_archive hooks at the end are the push rules (01-server_spec); the fields are the contract's.
"""

import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from psycopg import Connection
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


def text_postgres_can_store(doc):
    """Postgres text can't hold NUL or a lone surrogate (JSON "\\u0000", "\\udcff"): refused here (422), not a 500."""
    for name, value in doc:
        if isinstance(value, str):
            if "\x00" in value:
                raise ValueError(f"{name} contains a NUL character")
            try:
                value.encode("utf-8")
            except UnicodeEncodeError:
                raise ValueError(f"{name} is not valid text") from None
    return doc


class Category(sync.SyncDoc):
    book: Book
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    hidden: bool = False  # archived category; it is never archived with _deleted

    _text = model_validator(mode="after")(text_postgres_can_store)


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

    _text = model_validator(mode="after")(text_postgres_can_store)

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


class Subscription(sync.SyncDoc):
    """A recurring cost. The next renewal is computed from renews_on and period_months, never stored."""

    book: Book
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    amount_cents: int = Field(gt=0, le=MAX_CENTS, strict=True)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    period_months: int = Field(ge=1, le=120, strict=True)  # 1 = monthly, 12 = yearly
    renews_on: Day  # one real renewal date; every later one is counted from it

    _text = model_validator(mode="after")(text_postgres_can_store)


# ---- Push rules (01-server_spec, "Sync rules"): True = refuse, the device gets the server's row back --------------


def entry_is_locked(conn: Connection, doc: Entry | Subscription) -> bool:
    """An archived entry or subscription can't be changed (as calendar events): it is restored only from the Archive
    page. Archiving it again is fine, but only as it is: a _deleted push that changes any field is refused too."""
    table = SUBSCRIPTIONS if isinstance(doc, Subscription) else ENTRIES
    row = conn.execute(
        f"SELECT * FROM {table.name} WHERE id = %s AND archived_at IS NOT NULL", (doc.id,)
    ).fetchone()
    if row is None:
        return False
    if not doc.deleted:
        return True
    fields = [f for f in table.writable if f not in ("id", "created_at", "updated_at")]
    return any(getattr(doc, f) != row[f] for f in fields)


def entry_category_corrected(conn: Connection, entry: Entry) -> Entry:
    """A category of the other book is dropped (stored without a category and sent back). An unknown category is
    kept: categories and entries sync separately, so a new category can arrive after the entry that uses it."""
    if entry.category_id is None:
        return entry
    row = conn.execute("SELECT book FROM money_categories WHERE id = %s", (entry.category_id,)).fetchone()
    if row is not None and row["book"] != entry.book:
        return entry.model_copy(update={"category_id": None})
    return entry


def category_change_refused(conn: Connection, cat: Category) -> bool:
    """A category is never _deleted (archiving it is hidden), and never moves to the other book."""
    row = conn.execute("SELECT book FROM money_categories WHERE id = %s", (cat.id,)).fetchone()
    if row is None:
        return False  # a new one: a _deleted one is turned into hidden by category_archived
    return cat.deleted or row["book"] != cat.book


def category_archived(conn: Connection, id: UUID, archived_at: datetime) -> None:
    """A category that arrived new with _deleted (so the reject hook had no row to send back): kept, as hidden."""
    conn.execute(
        "UPDATE money_categories SET archived_at = NULL, hidden = true, seq = nextval('money_categories_seq')"
        " WHERE id = %s",
        (id,),
    )


CATEGORIES = sync.SyncTable(
    "money_categories", Category, on_archive=category_archived, reject=category_change_refused
)
ENTRIES = sync.SyncTable(
    "money_entries", Entry, server_owned=["eur_rate", "rate_on", "eur_cents"],
    reject=entry_is_locked,
    correct=entry_category_corrected,
)
SUBSCRIPTIONS = sync.SyncTable("money_subscriptions", Subscription, reject=entry_is_locked)
