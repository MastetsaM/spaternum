"""The /api/money routes (planning/specs/money/00-contract_spec.md, API): the two synced tables, budgets, totals
and the rate status. Contract stubs answer the final shapes; 01-server_spec fills them (data.py)."""

import logging
from contextlib import asynccontextmanager
from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg import Connection

from spaternum import sync
from spaternum.db import get_conn
from spaternum.money import rates
from spaternum.money.models import Budget, BudgetChange, PartyTotals, RateStatus, Totals
from spaternum.money.tables import BOOKS, CATEGORIES, ENTRIES, Book, Day

log = logging.getLogger("spaternum.money")


@asynccontextmanager
async def rates_lifespan(app):
    """The rate filler, inside the app's lifespan (FastAPI merges an included router's lifespan). rates.lifespan is
    looked up at each start, so a test can replace it."""
    async with rates.lifespan(app):
        yield


router = APIRouter(prefix="/money", lifespan=rates_lifespan)
router.include_router(sync.router(ENTRIES))
router.include_router(sync.router(CATEGORIES))

Month = Annotated[str, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="YYYY-MM")]
From = Annotated[Day | None, Query(alias="from")]
To = Annotated[Day | None, Query()]


def checked_range(from_: date | None, to: date | None) -> None:
    if from_ and to and from_ > to:
        raise HTTPException(422, "from is after to")


def zero_party(book: str) -> dict:
    return {"book": book, "income_cents": 0, "expense_cents": 0, "waiting": 0}


@router.get("/budgets", response_model=list[Budget])
def list_budgets(month: Month, book: Book, conn: Connection = Depends(get_conn)):
    """Every category of the book with a limit, with what's used that month (expenses only, in EUR)."""
    return []


@router.put("/budgets/{category_id}", response_model=Budget)
def set_budget(category_id: UUID, change: BudgetChange, conn: Connection = Depends(get_conn)):
    """Sets (EUR cents, > 0) or clears (null) a category's monthly limit; answers it for the current month."""
    raise HTTPException(404, "no such category")


@router.get("/totals", response_model=Totals)
def totals(book: Book | None = None, from_: From = None, to: To = None, conn: Connection = Depends(get_conn)):
    """Totals per book, category, client and project for the dates given (both optional, inclusive)."""
    checked_range(from_, to)
    books = [b for b in BOOKS if book in (None, b)]
    return {
        "from": from_,
        "to": to,
        "books": [
            {
                "book": b,
                "income_cents": 0,
                "expense_cents": 0,
                "transfer_in_cents": 0,
                "transfer_out_cents": 0,
                "waiting": 0,
                "by_category": [],
                "by_client": [],
                "by_project": [],
            }
            for b in books
        ],
    }


@router.get("/totals/clients/{id}", response_model=PartyTotals)
def client_totals(id: UUID, from_: From = None, to: To = None, conn: Connection = Depends(get_conn)):
    """One client's income and costs per book. An id with no entries answers zeros, not 404."""
    checked_range(from_, to)
    return {"id": id, "from": from_, "to": to, "books": [zero_party(b) for b in BOOKS]}


@router.get("/totals/projects/{id}", response_model=PartyTotals)
def project_totals(id: UUID, from_: From = None, to: To = None, conn: Connection = Depends(get_conn)):
    """One project's income and costs per book, as for a client."""
    checked_range(from_, to)
    return {"id": id, "from": from_, "to": to, "books": [zero_party(b) for b in BOOKS]}


@router.get("/rates/status", response_model=RateStatus)
def rate_status(conn: Connection = Depends(get_conn)):
    """How the ECB rates stand: the newest day cached, the last fetch attempt and its error, entries waiting."""
    return {"latest_day": None, "last_attempt_at": None, "last_error": None, "waiting": 0}
