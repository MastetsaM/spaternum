"""Money's contract (planning/specs/money/00-contract_spec.md): migration and starting categories, the two synced
tables (round trip, server-owned columns, numeric sent as a string), the push rules (422, never 500), the stub routes'
shapes, their validation, auth and the router's lifespan. The real logic is tested by money_test.py and
money_rates_test.py (01-server_spec)."""

import os
import uuid
from contextlib import asynccontextmanager

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum import migrate
from spaternum.money import rates

T0 = "2026-12-23T10:00:00.000Z"
T1 = "2026-12-23T11:00:00.000Z"
START_IDS = [f"00000000-0000-4000-8000-0000000000{n:02d}" for n in range(1, 13)]
FOOD = START_IDS[7]  # personal
CLIENT_WORK = START_IDS[0]  # business
ID = "11111111-1111-4111-8111-111111111111"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture(autouse=True)
def empty():
    sql("TRUNCATE money_entries, money_budgets, money_rates")
    sql("DELETE FROM money_categories WHERE NOT (id = ANY(%s::uuid[]))", (START_IDS,))
    yield
    sql("TRUNCATE money_entries, money_budgets, money_rates")
    sql("DELETE FROM money_categories WHERE NOT (id = ANY(%s::uuid[]))", (START_IDS,))


def entry(**fields):
    doc = {
        "id": str(uuid.uuid4()),
        "book": "personal",
        "kind": "expense",
        "to_book": None,
        "occurred_on": "2026-12-22",
        "amount_cents": 1250,
        "currency": "USD",
        "category_id": FOOD,
        "note": "lunch",
        "client_id": None,
        "project_id": None,
        "eur_rate": None,
        "rate_on": None,
        "eur_cents": None,
        "created_at": T0,
        "updated_at": T0,
        "_deleted": False,
    }
    doc.update(fields)
    return doc


def push(client, table, *docs):
    return client.post(f"/api/money/{table}/push", json=list(docs))


def pull(client, table):
    response = client.get(f"/api/money/{table}/pull?seq=0&limit=1000")
    assert response.status_code == 200, response.text
    return {d["id"]: d for d in response.json()["documents"]}


# ---- Migration --------------------------------------------------------------------------------------------------


def test_starting_categories_have_fixed_ids_six_per_book():
    rows = sql("SELECT id::text, book, name, hidden FROM money_categories ORDER BY id")
    assert [r["id"] for r in rows] == START_IDS
    assert [r["book"] for r in rows] == ["business"] * 6 + ["personal"] * 6
    assert [r["name"] for r in rows] == [
        "Client work", "Software", "Hardware", "Travel", "Taxes", "Other",
        "Salary", "Food", "Home", "Transport", "Health", "Other",
    ]  # fmt: skip
    assert not any(r["hidden"] for r in rows)


def test_migrations_run_again_apply_nothing():
    assert migrate.run(TEST_URL) == []
    assert sql("SELECT count(*) AS n FROM money_categories WHERE id = ANY(%s::uuid[])", (START_IDS,))[0]["n"] == 12


def test_starting_categories_reach_devices(client):
    docs = pull(client, "money_categories")
    assert set(START_IDS) <= set(docs)
    assert docs[FOOD] == {
        "id": FOOD,
        "book": "personal",
        "name": "Food",
        "hidden": False,
        "created_at": docs[FOOD]["created_at"],
        "updated_at": docs[FOOD]["updated_at"],
        "_deleted": False,
    }


# ---- Sync -------------------------------------------------------------------------------------------------------


def test_entry_round_trip_keeps_server_owned_columns_null(client):
    doc = entry(eur_rate="9.99", rate_on="2026-12-01", eur_cents=1)
    response = push(client, "money_entries", doc)
    assert response.status_code == 200, response.text
    assert response.json() == []
    pulled = pull(client, "money_entries")[doc["id"]]
    assert pulled == {**doc, "eur_rate": None, "rate_on": None, "eur_cents": None}
    assert sql("SELECT eur_rate, rate_on, eur_cents FROM money_entries")[0] == {
        "eur_rate": None,
        "rate_on": None,
        "eur_cents": None,
    }


def test_transfer_round_trip(client):
    doc = entry(book="business", kind="transfer", to_book="personal", category_id=None, currency="EUR")
    assert push(client, "money_entries", doc).json() == []
    assert pull(client, "money_entries")[doc["id"]]["to_book"] == "personal"


def test_category_round_trip_and_hidden(client):
    doc = {"id": ID, "book": "business", "name": "  Rent  ", "hidden": False, "created_at": T0, "updated_at": T0}
    assert push(client, "money_categories", doc).json() == []
    assert pull(client, "money_categories")[ID]["name"] == "Rent"  # trimmed
    assert push(client, "money_categories", {**doc, "hidden": True, "updated_at": T1}).json() == []
    assert pull(client, "money_categories")[ID]["hidden"] is True


def test_numeric_reaches_the_pull_as_a_string(client):
    doc = entry()
    push(client, "money_entries", doc)
    sql(
        "UPDATE money_entries SET eur_rate = 1.0823, rate_on = '2026-12-22', eur_cents = 1155,"
        " seq = nextval('money_entries_seq')"
    )
    pulled = pull(client, "money_entries")[doc["id"]]
    assert (pulled["eur_rate"], pulled["rate_on"], pulled["eur_cents"]) == ("1.0823", "2026-12-22", 1155)
    # a device pushes it back unchanged; the server keeps its own value
    assert push(client, "money_entries", {**pulled, "note": "dinner", "updated_at": T1}).json() == []
    assert sql("SELECT eur_rate::text AS r, note FROM money_entries")[0] == {"r": "1.0823", "note": "dinner"}


def test_largest_amount_is_taken(client):
    doc = entry(amount_cents=1_000_000_000_000)
    assert push(client, "money_entries", doc).status_code == 200
    assert pull(client, "money_entries")[doc["id"]]["amount_cents"] == 1_000_000_000_000


BAD_ENTRIES = {
    "amount 0": {"amount_cents": 0},
    "amount negative": {"amount_cents": -5},
    "amount fraction": {"amount_cents": 1.5},
    "amount float": {"amount_cents": 5.0},
    "amount text": {"amount_cents": "5"},
    "amount bool": {"amount_cents": True},
    "amount over limit": {"amount_cents": 1_000_000_000_001},
    "amount missing": {"amount_cents": None},
    "currency lower": {"currency": "usd"},
    "currency long": {"currency": "EURO"},
    "currency empty": {"currency": ""},
    "no such day": {"occurred_on": "2026-02-30"},
    "date with time": {"occurred_on": "2026-12-22T10:00:00"},
    "date as number": {"occurred_on": 20261222},
    "unknown book": {"book": "family"},
    "unknown kind": {"kind": "refund"},
    "transfer without to_book": {"kind": "transfer", "category_id": None},
    "transfer to same book": {"kind": "transfer", "to_book": "personal", "category_id": None},
    "transfer with category": {"kind": "transfer", "to_book": "business"},
    "transfer with client": {"kind": "transfer", "to_book": "business", "category_id": None, "client_id": ID},
    "transfer with project": {"kind": "transfer", "to_book": "business", "category_id": None, "project_id": ID},
    "expense with to_book": {"to_book": "business"},
    "income with to_book": {"kind": "income", "to_book": "business"},
    "note too long": {"note": "x" * 2001},
    "bad category id": {"category_id": "food"},
}


@pytest.mark.parametrize("fields", BAD_ENTRIES.values(), ids=BAD_ENTRIES.keys())
def test_bad_entry_is_refused_with_422(client, fields):
    response = push(client, "money_entries", entry(**fields))
    assert response.status_code == 422, response.text
    assert sql("SELECT count(*) AS n FROM money_entries")[0]["n"] == 0


BAD_CATEGORIES = {
    "empty name": {"name": "   "},
    "long name": {"name": "x" * 81},
    "unknown book": {"book": "family"},
    "no name": {"name": None},
}


@pytest.mark.parametrize("fields", BAD_CATEGORIES.values(), ids=BAD_CATEGORIES.keys())
def test_bad_category_is_refused_with_422(client, fields):
    doc = {"id": ID, "book": "business", "name": "Rent", "hidden": False, "created_at": T0, "updated_at": T0}
    response = push(client, "money_categories", {**doc, **fields})
    assert response.status_code == 422, response.text


def test_existing_synced_table_is_unchanged(client):
    """Calendar's pull/push answers exactly what it did before money changed sync.py."""
    event = {
        "id": str(uuid.uuid4()),
        "title": "Dentist",
        "notes": "",
        "all_day": False,
        "start_at": "2026-12-23T10:00:00.000Z",
        "end_at": "2026-12-23T11:00:00.000Z",
        "time_zone": "Europe/Lisbon",
        "rrule": None,
        "series_id": None,
        "original_start": None,
        "cancelled": False,
        "show_as": "busy",
        "created_at": T0,
        "updated_at": T0,
        "_deleted": False,
    }
    try:
        assert client.post("/api/calendar/calendar_events/push", json=[event]).json() == []
        pulled = client.get("/api/calendar/calendar_events/pull?seq=0&limit=1000").json()["documents"]
        assert [d for d in pulled if d["id"] == event["id"]] == [event]
        # an older push gets the server's row back, unchanged
        older = {**event, "title": "Old", "updated_at": "2026-12-01T00:00:00.000Z"}
        assert client.post("/api/calendar/calendar_events/push", json=[older]).json() == [event]
    finally:
        sql("DELETE FROM calendar_events WHERE id = %s", (event["id"],))


# ---- Stub routes: final shapes ----------------------------------------------------------------------------------


BOOK_TOTALS_KEYS = {
    "book", "income_cents", "expense_cents", "transfer_in_cents", "transfer_out_cents", "waiting",
    "by_category", "by_client", "by_project",
}  # fmt: skip


def test_budgets_answer_a_list(client):
    response = client.get("/api/money/budgets?month=2026-12&book=business")
    assert response.status_code == 200
    assert response.json() == []


def test_set_budget_for_unknown_category_is_404(client):
    response = client.put(f"/api/money/budgets/{ID}", json={"limit_cents": 30000})
    assert response.status_code == 404
    assert response.json() == {"detail": "no such category"}


def test_totals_answer_both_books_business_first(client):
    response = client.get("/api/money/totals")
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"from", "to", "books"}
    assert (body["from"], body["to"]) == (None, None)
    assert [b["book"] for b in body["books"]] == ["business", "personal"]
    for b in body["books"]:
        assert set(b) == BOOK_TOTALS_KEYS
        assert all(isinstance(b[k], int) for k in BOOK_TOTALS_KEYS - {"book", "by_category", "by_client", "by_project"})


def test_totals_for_one_book_and_dates(client):
    body = client.get("/api/money/totals?book=personal&from=2026-01-01&to=2026-12-31").json()
    assert (body["from"], body["to"]) == ("2026-01-01", "2026-12-31")
    assert [b["book"] for b in body["books"]] == ["personal"]


def test_totals_with_one_date(client):
    body = client.get("/api/money/totals?from=2026-12-01").json()
    assert (body["from"], body["to"]) == ("2026-12-01", None)


@pytest.mark.parametrize("party", ["clients", "projects"])
def test_party_totals_answer_zeros_for_both_books(client, party):
    response = client.get(f"/api/money/totals/{party}/{ID}?from=2026-01-01&to=2026-12-31")
    assert response.status_code == 200
    assert response.json() == {
        "id": ID,
        "from": "2026-01-01",
        "to": "2026-12-31",
        "books": [
            {"book": "business", "income_cents": 0, "expense_cents": 0, "waiting": 0},
            {"book": "personal", "income_cents": 0, "expense_cents": 0, "waiting": 0},
        ],
    }


def test_rate_status_answers_its_shape(client):
    response = client.get("/api/money/rates/status")
    assert response.status_code == 200
    assert response.json() == {"latest_day": None, "last_attempt_at": None, "last_error": None, "waiting": 0}


# ---- Validation: 4xx, never 500 ---------------------------------------------------------------------------------

BAD_QUERIES = [
    "/api/money/budgets?month=2026-13&book=business",
    "/api/money/budgets?month=2026-00&book=business",
    "/api/money/budgets?month=2026-1&book=business",
    "/api/money/budgets?month=2026-12-01&book=business",
    "/api/money/budgets?month=2026-12&book=family",
    "/api/money/budgets?month=2026-12",
    "/api/money/budgets?book=business",
    "/api/money/totals?book=family",
    "/api/money/totals?from=2026-02-30",
    "/api/money/totals?from=2026-12-01T00:00:00",
    "/api/money/totals?to=yesterday",
    "/api/money/totals?from=2026-12-31&to=2026-12-01",
    f"/api/money/totals/clients/{ID}?from=2026-12-31&to=2026-12-01",
    f"/api/money/totals/projects/{ID}?to=2026-12-32",
    "/api/money/totals/clients/not-a-uuid",
    "/api/money/totals/projects/not-a-uuid",
    "/api/money/money_entries/pull?limit=0",
    "/api/money/money_categories/pull?seq=abc",
]


@pytest.mark.parametrize("path", BAD_QUERIES)
def test_bad_query_is_422(client, path):
    response = client.get(path)
    assert response.status_code == 422, response.text
    assert "detail" in response.json()


BAD_BUDGETS = {
    "zero": {"limit_cents": 0},
    "negative": {"limit_cents": -100},
    "fraction": {"limit_cents": 1.5},
    "text": {"limit_cents": "300"},
    "over limit": {"limit_cents": 1_000_000_000_001},
    "missing": {},
    "not an object": [1],
}


@pytest.mark.parametrize("body", BAD_BUDGETS.values(), ids=BAD_BUDGETS.keys())
def test_bad_budget_is_422(client, body):
    response = client.put(f"/api/money/budgets/{FOOD}", json=body)
    assert response.status_code == 422, response.text


def test_budget_with_bad_category_id_is_422(client):
    assert client.put("/api/money/budgets/food", json={"limit_cents": 100}).status_code == 422


def test_push_that_is_not_a_list_is_422(client):
    assert client.post("/api/money/money_entries/push", json={"id": ID}).status_code == 422
    assert client.post("/api/money/money_entries/push", content=b"not json").status_code == 422


# ---- Auth -------------------------------------------------------------------------------------------------------

ROUTES = [
    ("GET", "/api/money/money_entries/pull"),
    ("POST", "/api/money/money_entries/push"),
    ("GET", "/api/money/money_categories/pull"),
    ("POST", "/api/money/money_categories/push"),
    ("GET", "/api/money/budgets?month=2026-12&book=business"),
    ("PUT", f"/api/money/budgets/{FOOD}"),
    ("GET", "/api/money/totals"),
    ("GET", f"/api/money/totals/clients/{ID}"),
    ("GET", f"/api/money/totals/projects/{ID}"),
    ("GET", "/api/money/rates/status"),
]


@pytest.mark.parametrize("method,path", ROUTES)
def test_every_route_needs_the_token(client, method, path):
    assert client.request(method, path, headers={"Authorization": ""}).status_code == 401
    assert client.request(method, path, headers={"Authorization": "Bearer wrong"}).status_code == 401


# ---- OpenAPI ----------------------------------------------------------------------------------------------------


def test_openapi_has_every_route_and_shape(client):
    spec = client.get("/openapi.json").json()
    paths = spec["paths"]
    for method, path in ROUTES:
        path = path.split("?")[0].replace(FOOD, "{category_id}").replace(ID, "{id}")
        assert method.lower() in paths[path], path
    schemas = spec["components"]["schemas"]
    for name in ["Entry", "Category", "Budget", "BudgetChange", "Totals", "BookTotals", "CategorySums",
                 "ClientSums", "ProjectSums", "PartyTotals", "PartyBook", "RateStatus"]:  # fmt: skip
        assert name in schemas, name
    assert {"from", "to", "books"} == set(schemas["Totals"]["properties"])
    assert {"id", "from", "to", "books"} == set(schemas["PartyTotals"]["properties"])
    totals_params = {p["name"] for p in paths["/api/money/totals"]["get"]["parameters"]}
    assert totals_params - {"authorization"} == {"book", "from", "to"}
    assert schemas["Entry"]["properties"]["eur_rate"]["anyOf"][0] == {"type": "string"}


# ---- Archive and lifespan ---------------------------------------------------------------------------------------


def test_archive_page_still_works_with_money(client):
    response = client.get("/api/archive")
    assert response.status_code == 200
    assert client.get("/api/archive?type=entry").json() == []
    assert client.post(f"/api/archive/money/{ID}/restore").status_code == 404


def test_router_lifespan_runs_once_per_app_start(monkeypatch):
    from spaternum.main import create_app

    starts = []

    @asynccontextmanager
    async def counting(app):
        starts.append(app.state.pool is not None)  # inside the app's lifespan: the pool exists
        yield

    monkeypatch.setattr(rates, "lifespan", counting)
    token = os.environ["API_TOKEN"]
    with TestClient(create_app(), headers={"Authorization": f"Bearer {token}"}) as c:
        assert c.get("/api/money/rates/status").status_code == 200
        assert starts == [True]  # not again per request
    assert starts == [True]
    with TestClient(create_app()):  # an app can start only once (the MCP manager): a second app
        pass
    assert starts == [True, True]


def test_ecb_is_off_in_tests():
    assert rates.base() == ""
