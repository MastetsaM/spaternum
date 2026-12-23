"""The /api/money routes (planning/specs/money/00-contract_spec.md, API): the two synced tables, budgets, totals
and the rate status. The queries are in data.py, the ECB rates in rates.py (01-server_spec)."""

import logging
from contextlib import asynccontextmanager
from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg import Connection

from spaternum import sync
from spaternum.db import get_conn
from spaternum.money import data, rates
from spaternum.money.models import Budget, BudgetChange, PartyTotals, RateStatus, Totals
from spaternum.money.tables import CATEGORIES, ENTRIES, Book, Day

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

# Years 0001-9998: month_range also needs the next month's first day
YEAR = r"(000[1-9]|00[1-9]\d|0[1-9]\d{2}|[1-8]\d{3}|9[0-8]\d{2}|99[0-8]\d|999[0-8])"
Month = Annotated[str, Query(pattern=rf"^{YEAR}-(0[1-9]|1[0-2])$", description="YYYY-MM, years 0001 to 9998")]
From = Annotated[Day | None, Query(alias="from")]
To = Annotated[Day | None, Query()]


def checked_range(from_: date | None, to: date | None) -> None:
    if from_ and to and from_ > to:
        raise HTTPException(422, "from is after to")


@router.get("/budgets", response_model=list[Budget])
def list_budgets(month: Month, book: Book, conn: Connection = Depends(get_conn)):
    """Every category of the book with a limit (hidden ones too), by name, with what's used that month (expenses
    only, in EUR) and how many of that month's expenses still wait for a rate."""
    try:
        return data.budgets(conn, book, month)
    except ValueError as exc:  # a month the calendar can't hold (the pattern should already stop it)
        raise HTTPException(422, str(exc)) from None


@router.put("/budgets/{category_id}", response_model=Budget)
def set_budget(
    category_id: UUID, change: BudgetChange, month: Month | None = None, conn: Connection = Depends(get_conn)
):
    """Sets (EUR cents, > 0) or clears (null) a category's monthly limit; answers it for `month` (default: the
    current month), so the screen can show the answer without reading the list again."""
    budget = data.set_budget(conn, category_id, change.limit_cents, month or date.today().strftime("%Y-%m"))
    if budget is None:
        raise HTTPException(404, "no such category")
    log.info("budget %s: %s", category_id, change.limit_cents)
    return budget


@router.get("/totals", response_model=Totals)
def totals(book: Book | None = None, from_: From = None, to: To = None, conn: Connection = Depends(get_conn)):
    """Totals per book, category, client and project for the dates given (both optional, inclusive)."""
    checked_range(from_, to)
    return data.totals(conn, book, from_, to)


@router.get("/totals/clients/{id}", response_model=PartyTotals)
def client_totals(id: UUID, from_: From = None, to: To = None, conn: Connection = Depends(get_conn)):
    """One client's income and costs per book. An id with no entries answers zeros, not 404."""
    checked_range(from_, to)
    return data.party_totals(conn, "client_id", id, from_, to)


@router.get("/totals/projects/{id}", response_model=PartyTotals)
def project_totals(id: UUID, from_: From = None, to: To = None, conn: Connection = Depends(get_conn)):
    """One project's income and costs per book, as for a client."""
    checked_range(from_, to)
    return data.party_totals(conn, "project_id", id, from_, to)


@router.get("/rates/status", response_model=RateStatus)
def rate_status(conn: Connection = Depends(get_conn)):
    """How the ECB rates stand: the newest day cached, the last fetch attempt and its error, entries waiting."""
    st = rates.status()
    return {
        "latest_day": rates.latest_day(conn),
        "last_attempt_at": st.last_attempt_at,
        "last_error": st.last_error,
        "waiting": rates.waiting_count(conn),
    }
