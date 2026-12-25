"""Money part 2's contract (planning/specs/money/10-contract2_spec.md): the migration, the subscriptions' sync, the
invoices' rate trigger and unique number, the routes' shapes, validation and auth, and the modules' names(). What the
routes do is tested in money_invoices_test.py and money_yearly_test.py."""

import dataclasses
import json
import uuid
from datetime import date
from decimal import Decimal

import psycopg
import pytest
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum import clients, migrate, projects

T0 = "2026-12-25T10:00:00.000Z"
T1 = "2026-12-25T11:00:00.000Z"
ID = "11111111-1111-4111-8111-111111111111"
CLIENT_WORK = "00000000-0000-4000-8000-000000000001"
TABLES = "money_subscriptions, money_invoices, money_entries, money_rates, clients, projects"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture(autouse=True)
def empty():
    sql(f"TRUNCATE {TABLES}")
    yield
    sql(f"TRUNCATE {TABLES}")


def subscription(**fields):
    return {
        "id": str(uuid.uuid4()),
        "book": "business",
        "name": "Adobe CC",
        "amount_cents": 1250,
        "currency": "EUR",
        "period_months": 1,
        "renews_on": "2027-01-31",
        "created_at": T0,
        "updated_at": T0,
        "_deleted": False,
        **fields,
    }


def send(client, method, path, body):
    """The body with ASCII escapes: the test client's own json= can't write a lone surrogate."""
    return client.request(method, path, content=json.dumps(body), headers={"Content-Type": "application/json"})


def push(client, *docs):
    return send(client, "POST", "/api/money/money_subscriptions/push", list(docs))


def pull(client):
    response = client.get("/api/money/money_subscriptions/pull?seq=0&limit=1000")
    assert response.status_code == 200, response.text
    return {d["id"]: d for d in response.json()["documents"]}


def new_invoice(**fields):
    return {
        "book": "business",
        "number": "FT 2026/7",
        "client_id": ID,
        "amount_cents": 50000,
        "currency": "EUR",
        "occurred_on": "2026-12-20",
        "due_on": "2027-01-19",
        **fields,
    }


def add_client(id=ID, name="Acme"):
    sql("INSERT INTO clients (id, name) VALUES (%s, %s)", (id, name))


def insert_invoice(**fields):
    row = {"id": uuid.uuid4(), **new_invoice(**fields)}
    return sql(
        "INSERT INTO money_invoices (id, book, number, client_id, amount_cents, currency, occurred_on, due_on)"
        " VALUES (%(id)s, %(book)s, %(number)s, %(client_id)s, %(amount_cents)s, %(currency)s, %(occurred_on)s,"
        " %(due_on)s) RETURNING *",
        row,
    )[0]


# ---- Migration --------------------------------------------------------------------------------------------------


def test_migration_applies_on_part_1s_data_and_only_once(client):
    entry_id = uuid.uuid4()
    sql(
        "INSERT INTO money_entries (id, book, kind, occurred_on, amount_cents, currency, created_at, updated_at, seq)"
        " VALUES (%s, 'business', 'income', '2026-12-01', 1000, 'EUR', now(), now(), nextval('money_entries_seq'))",
        (entry_id,),
    )
    before = sql("SELECT * FROM money_entries")
    # Back to part 1's tables
    sql("DROP TABLE money_subscriptions, money_invoices")
    sql("DROP SEQUENCE money_subscriptions_seq")
    sql("DELETE FROM schema_migrations WHERE name = 'money/004_subscriptions_invoices.sql'")
    assert migrate.run(TEST_URL) == ["money/004_subscriptions_invoices.sql"]
    assert migrate.run(TEST_URL) == []
    assert sql("SELECT * FROM money_entries") == before
    assert push(client, subscription()).json() == []


def test_eur_invoice_gets_its_euro_value():
    row = insert_invoice()
    assert (row["eur_rate"], row["rate_on"], row["eur_cents"]) == (Decimal(1), date(2026, 12, 20), 50000)
    assert row["paid_on"] is row["pdf_id"] is row["entry_id"] is row["archived_at"] is None
    assert row["created_at"] and row["updated_at"]


def test_usd_invoice_gets_that_days_rate_or_waits():
    sql("INSERT INTO money_rates (day, currency, rate) VALUES ('2026-12-18', 'USD', 1.25)")
    row = insert_invoice(currency="USD", occurred_on="2026-12-18")
    assert (row["eur_rate"], row["rate_on"], row["eur_cents"]) == (Decimal("1.25"), date(2026, 12, 18), 40000)
    row = insert_invoice(number="FT 2026/8", currency="USD", occurred_on="2026-11-02")
    assert (row["eur_rate"], row["rate_on"], row["eur_cents"]) == (None, None, None)


def test_a_number_is_stored_once_whatever_its_case_archived_ones_too():
    insert_invoice(number="FT 2026/7")
    with pytest.raises(psycopg.errors.UniqueViolation):
        insert_invoice(number="ft 2026/7")
    sql("UPDATE money_invoices SET archived_at = now()")
    with pytest.raises(psycopg.errors.UniqueViolation):
        insert_invoice(number="Ft 2026/7", book="personal")


# ---- Subscriptions ----------------------------------------------------------------------------------------------


def test_subscription_round_trip(client):
    doc = subscription()
    response = push(client, {**doc, "name": "  Adobe CC  "})
    assert response.status_code == 200, response.text
    assert pull(client) == {doc["id"]: doc}  # trimmed; the date stays a plain date
    assert push(client, {**doc, "period_months": 12, "updated_at": T1}).json() == []
    assert pull(client)[doc["id"]]["period_months"] == 12
    assert push(client, {**doc, "_deleted": True, "updated_at": "2026-12-25T12:00:00.000Z"}).json() == []
    assert pull(client)[doc["id"]]["_deleted"] is True
    assert sql("SELECT archived_at FROM money_subscriptions")[0]["archived_at"] is not None


BAD_SUBSCRIPTIONS = {
    "amount 0": {"amount_cents": 0},
    "amount fraction": {"amount_cents": 1.5},
    "amount over limit": {"amount_cents": 1_000_000_000_001},
    "period 0": {"period_months": 0},
    "period 121": {"period_months": 121},
    "period fraction": {"period_months": 1.5},
    "period text": {"period_months": "1"},
    "no such day": {"renews_on": "2027-02-29"},
    "date with time": {"renews_on": "2027-01-31T10:00:00"},
    "currency lower": {"currency": "eur"},
    "empty name": {"name": "  "},
    "long name": {"name": "x" * 81},
    "NUL in the name": {"name": "a\x00b"},
    "lone surrogate in the name": {"name": "a\udcffb"},
    "unknown book": {"book": "family"},
}


@pytest.mark.parametrize("fields", BAD_SUBSCRIPTIONS.values(), ids=BAD_SUBSCRIPTIONS.keys())
def test_bad_subscription_is_422(client, fields):
    response = push(client, subscription(**fields))
    assert response.status_code == 422, response.text
    assert sql("SELECT count(*) AS n FROM money_subscriptions")[0]["n"] == 0


# ---- The routes' shapes -----------------------------------------------------------------------------------------

INVOICE_KEYS = {
    "id", "book", "number", "client_id", "amount_cents", "currency", "occurred_on", "due_on", "paid_on", "pdf_id",
    "entry_id", "entry_archived", "eur_cents", "created_at", "updated_at",
}  # fmt: skip


def test_every_invoice_answer_has_the_shape(client, tmp_path):
    client.app.state.settings = dataclasses.replace(client.app.state.settings, data_dir=tmp_path)
    add_client()
    created = client.post("/api/money/invoices", json=new_invoice())
    assert created.status_code == 201, created.text
    url = f"/api/money/invoices/{created.json()['id']}"
    answers = [
        created,
        client.get(url),
        client.patch(url, json={"number": "FT 2026/9"}),
        client.put(f"{url}/pdf", content=b"%PDF-1.7 test"),
        client.post(f"{url}/paid", json={"paid_on": "2026-12-20"}),
        client.post(f"{url}/unpaid"),
        client.post(f"{url}/paid", json={"paid_on": "2026-12-20"}),
        client.post(f"{url}/entry", json={"category_id": CLIENT_WORK}),
    ]
    for response in answers:
        assert response.status_code in (200, 201), response.text
        assert set(response.json()) == INVOICE_KEYS
    assert [set(i) for i in client.get("/api/money/invoices?book=business").json()] == [INVOICE_KEYS]
    assert client.post(f"{url}/archive").json() == {"status": "archived"}


def test_invoice_totals(client):
    response = client.get("/api/money/totals/invoices?book=business&from=2026-01-01")
    assert response.status_code == 200, response.text
    assert response.json() == {
        "book": "business",
        "from": "2026-01-01",
        "to": None,
        "paid_count": 0,
        "paid_cents": 0,
        "unpaid_count": 0,
        "unpaid_cents": 0,
        "waiting": 0,
    }


@pytest.mark.parametrize("file,first", [("summary", "Part;"), ("entries", "Date;"), ("invoices", "Number;")])
def test_csv(client, file, first):
    response = client.get(f"/api/money/csv?file={file}&book=business&year=2026")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    text = response.content.decode("utf-8")
    assert text.startswith("\ufeff" + first) and text.endswith("\r\n")


# ---- Validation: 422, never 500 ---------------------------------------------------------------------------------

BAD_FIELDS = {
    "empty number": {"number": "  "},
    "long number": {"number": "x" * 81},
    "NUL in the number": {"number": "FT\x00"},
    "lone surrogate in the number": {"number": "FT\udcff"},
    "null number": {"number": None},
    "bad client": {"client_id": "acme"},
    "null client": {"client_id": None},
    "amount 0": {"amount_cents": 0},
    "amount fraction": {"amount_cents": 1.5},
    "amount bool": {"amount_cents": True},
    "amount text": {"amount_cents": "5"},
    "amount over limit": {"amount_cents": 1_000_000_000_001},
    "currency lower": {"currency": "eur"},
    "no such day": {"due_on": "2027-02-29"},
    "date with time": {"occurred_on": "2026-12-20T10:00:00"},
    "null date": {"due_on": None},
    "unknown book": {"book": "family"},
    "paid_on isn't set this way": {"paid_on": "2026-12-20"},
    "unknown field": {"status": "paid"},
    "due before the date": {"occurred_on": "2026-12-20", "due_on": "2026-12-19"},
}


@pytest.mark.parametrize("fields", BAD_FIELDS.values(), ids=BAD_FIELDS.keys())
def test_bad_invoice_is_422(client, fields):
    add_client()
    row = insert_invoice(number="FT 2026/1")
    created = send(client, "POST", "/api/money/invoices", new_invoice(**fields))
    assert created.status_code == 422, created.text
    changed = send(client, "PATCH", f"/api/money/invoices/{row['id']}", fields)
    assert changed.status_code == 422, changed.text
    assert [r["number"] for r in sql("SELECT number FROM money_invoices")] == ["FT 2026/1"]


def test_an_invoice_needs_every_field(client):
    for name in new_invoice():
        body = new_invoice()
        del body[name]
        assert client.post("/api/money/invoices", json=body).status_code == 422, name


def test_due_before_the_date_has_a_plain_message(client):
    add_client()
    response = client.post("/api/money/invoices", json=new_invoice(due_on="2026-12-19"))
    assert response.json() == {"detail": "due before the invoice's date"}
    assert client.post("/api/money/invoices", json=new_invoice(due_on="2026-12-20")).status_code == 201


BAD_REQUESTS = [
    ("GET", "/api/money/invoices", None),
    ("GET", "/api/money/invoices?book=family", None),
    ("GET", "/api/money/invoices/not-a-uuid", None),
    ("GET", "/api/money/invoices/not-a-uuid/pdf", None),
    ("POST", "/api/money/invoices", [1]),
    ("POST", f"/api/money/invoices/{ID}/paid", {}),
    ("POST", f"/api/money/invoices/{ID}/paid", {"paid_on": None}),
    ("POST", f"/api/money/invoices/{ID}/paid", {"paid_on": "2026-02-30"}),
    ("POST", f"/api/money/invoices/{ID}/entry", {}),
    ("POST", f"/api/money/invoices/{ID}/entry", {"category_id": "work"}),
    ("GET", "/api/money/totals/invoices", None),
    ("GET", "/api/money/totals/invoices?book=business&from=2026-02-30", None),
    ("GET", "/api/money/totals/invoices?book=business&from=2026-12-31&to=2026-12-01", None),
    ("GET", "/api/money/csv?file=budgets&book=business&year=2026", None),
    ("GET", "/api/money/csv?file=summary&book=family&year=2026", None),
    ("GET", "/api/money/csv?file=summary&book=business&year=0", None),
    ("GET", "/api/money/csv?file=summary&book=business&year=10000", None),
    ("GET", "/api/money/csv?file=summary&book=business&year=soon", None),
    ("GET", "/api/money/csv?file=summary&book=business", None),
]


@pytest.mark.parametrize("method,path,body", BAD_REQUESTS)
def test_bad_request_is_422(client, method, path, body):
    response = client.request(method, path, json=body)
    assert response.status_code == 422, response.text


# ---- Auth and OpenAPI -------------------------------------------------------------------------------------------

ROUTES = [
    ("GET", "/api/money/money_subscriptions/pull"),
    ("POST", "/api/money/money_subscriptions/push"),
    ("GET", "/api/money/invoices?book=business"),
    ("GET", f"/api/money/invoices/{ID}"),
    ("POST", "/api/money/invoices"),
    ("PATCH", f"/api/money/invoices/{ID}"),
    ("POST", f"/api/money/invoices/{ID}/paid"),
    ("POST", f"/api/money/invoices/{ID}/unpaid"),
    ("POST", f"/api/money/invoices/{ID}/entry"),
    ("POST", f"/api/money/invoices/{ID}/archive"),
    ("PUT", f"/api/money/invoices/{ID}/pdf"),
    ("GET", f"/api/money/invoices/{ID}/pdf"),
    ("GET", "/api/money/totals/invoices?book=business"),
    ("GET", "/api/money/csv?file=summary&book=business&year=2026"),
]


@pytest.mark.parametrize("method,path", ROUTES)
def test_every_route_needs_the_token(client, method, path):
    assert client.request(method, path, headers={"Authorization": ""}).status_code == 401
    assert client.request(method, path, headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_openapi_has_every_route_and_shape(client):
    spec = client.get("/openapi.json").json()
    for method, path in ROUTES:
        path = path.split("?")[0].replace(ID, "{id}")
        assert method.lower() in spec["paths"][path], path
    schemas = spec["components"]["schemas"]
    assert set(schemas["Invoice"]["properties"]) == INVOICE_KEYS == set(schemas["Invoice"]["required"])
    fields = set(new_invoice())
    assert set(schemas["NewInvoice"]["properties"]) == fields == set(schemas["NewInvoice"]["required"])
    change = schemas["InvoiceChange"]
    assert set(change["properties"]) == fields and "required" not in change
    assert not any("default" in p for p in change["properties"].values())  # left out, never null
    assert set(schemas["Subscription"]["properties"]) == set(subscription())
    assert set(schemas["InvoiceTotals"]["properties"]) == {
        "book", "from", "to", "paid_count", "paid_cents", "unpaid_count", "unpaid_cents", "waiting",
    }  # fmt: skip


# ---- Names for the CSV ------------------------------------------------------------------------------------------


def names_of(module, ids):
    with psycopg.connect(TEST_URL, row_factory=dict_row) as conn:
        return module.names(conn, ids)


def test_client_names_include_archived_ones_and_leave_out_unknown_ids():
    active, archived = uuid.uuid4(), uuid.uuid4()
    sql("INSERT INTO clients (id, name, archived_at) VALUES (%s, 'Acme', NULL), (%s, 'Old', now())", (active, archived))
    assert names_of(clients, [active, archived, uuid.uuid4()]) == {active: "Acme", archived: "Old"}
    assert names_of(clients, []) == {}


def test_project_names_include_archived_ones_and_leave_out_unknown_ids():
    active, archived = uuid.uuid4(), uuid.uuid4()
    sql(
        "INSERT INTO projects (id, name, folder, archived_at) VALUES (%s, 'Site', 'site', NULL), (%s, 'Shop', 'shop', now())",
        (active, archived),
    )
    assert names_of(projects, [active, archived, uuid.uuid4()]) == {active: "Site", archived: "Shop"}
    assert names_of(projects, []) == {}
