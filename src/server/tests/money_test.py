"""Money's server rules (planning/specs/money/01-server_spec.md): push rules for entries and categories, budgets,
totals per book / client / project, the Archive page, bad input (4xx, never 500) and the database down.
The ECB rates are in money_rates_test.py."""

import json
import os
import uuid
from datetime import date

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from conftest import TEST_URL, later
from spaternum import db
from spaternum.money import data, rates
from spaternum.money.archive import amount_text, entry_title

T0 = "2026-12-23T10:00:00.000Z"
T1 = "2026-12-23T11:00:00.000Z"
T2 = "2026-12-23T12:00:00.000Z"
START_IDS = [f"00000000-0000-4000-8000-0000000000{n:02d}" for n in range(1, 13)]
CLIENT_WORK, SOFTWARE = START_IDS[0], START_IDS[1]  # business
SALARY, FOOD = START_IDS[6], START_IDS[7]  # personal
CLIENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
CLIENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
PROJECT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
UNKNOWN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
NEW_CAT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else cur.rowcount


def clean():
    sql("TRUNCATE money_entries, money_budgets, money_rates")
    sql("DELETE FROM money_categories WHERE NOT (id = ANY(%s::uuid[]))", (START_IDS,))
    sql("UPDATE money_categories SET hidden = false, archived_at = NULL")


@pytest.fixture(autouse=True)
def empty():
    clean()
    rates.reset_status()
    yield
    clean()


def entry(**fields):
    doc = {
        "id": str(uuid.uuid4()), "book": "personal", "kind": "expense", "to_book": None, "occurred_on": "2026-12-15",
        "amount_cents": 1000, "currency": "EUR", "category_id": FOOD, "note": "", "client_id": None,
        "project_id": None, "eur_rate": None, "rate_on": None, "eur_cents": None, "created_at": T0, "updated_at": T0,
        "_deleted": False,
    }  # fmt: skip
    doc.update(fields)
    return doc


def push(client, table, *docs):
    response = client.post(f"/api/money/{table}/push", json=list(docs))
    assert response.status_code == 200, response.text
    return response.json()


def put(client, *docs):
    return push(client, "money_entries", *docs)


def pull(client, table="money_entries"):
    body = client.get(f"/api/money/{table}/pull?seq=0&limit=1000").json()
    return {d["id"]: d for d in body["documents"]}


# ---- Push rules: entries -------------------------------------------------------------------------------------------


def test_archived_entry_is_locked_and_the_server_row_comes_back(client):
    e = entry(note="lunch")
    put(client, e)
    put(client, {**e, "_deleted": True, "updated_at": T1})
    server = pull(client)[e["id"]]
    assert server["_deleted"] is True
    edit = {**e, "note": "edited", "updated_at": T2}  # a later edit from a device that missed the archive
    assert put(client, edit) == [server]
    assert sql("SELECT note, archived_at IS NOT NULL AS gone FROM money_entries")[0] == {"note": "lunch", "gone": True}


def test_archiving_an_archived_entry_again_is_fine(client):
    e = entry()
    put(client, {**e, "_deleted": True})
    first = sql("SELECT archived_at FROM money_entries")[0]["archived_at"]
    assert put(client, {**e, "_deleted": True, "updated_at": T1}) == []
    assert sql("SELECT archived_at FROM money_entries")[0]["archived_at"] == first


def test_active_entry_edits_latest_wins(client):
    e = entry(note="a")
    put(client, e)
    assert put(client, {**e, "note": "b", "updated_at": T1}) == []
    older = {**e, "note": "old", "updated_at": "2026-12-01T00:00:00.000Z"}
    assert put(client, older)[0]["note"] == "b"


# ---- Push rules: categories ----------------------------------------------------------------------------------------


def cat(**fields):
    return {"id": NEW_CAT, "book": "business", "name": "Rent", "hidden": False, "created_at": T0, "updated_at": T0,
            **fields}  # fmt: skip


def test_category_deleted_push_is_refused_with_the_server_row(client):
    push(client, "money_categories", cat())
    server = pull(client, "money_categories")[NEW_CAT]
    assert push(client, "money_categories", cat(_deleted=True, updated_at=T1)) == [server]
    assert sql("SELECT archived_at FROM money_categories WHERE id = %s", (NEW_CAT,))[0]["archived_at"] is None


def test_starting_category_deleted_is_refused(client):
    refused = push(client, "money_categories", {**cat(id=FOOD, book="personal", name="Food"), "_deleted": True,
                                                "updated_at": later()})  # fmt: skip
    assert [r["id"] for r in refused] == [FOOD]
    assert refused[0]["_deleted"] is False


def test_category_book_change_is_refused(client):
    push(client, "money_categories", cat())
    refused = push(client, "money_categories", cat(book="personal", updated_at=T1))
    assert refused[0]["book"] == "business"
    assert sql("SELECT book FROM money_categories WHERE id = %s", (NEW_CAT,))[0]["book"] == "business"


def test_category_hidden_and_rename_work(client):
    push(client, "money_categories", cat())
    assert push(client, "money_categories", cat(hidden=True, name="Office rent", updated_at=T1)) == []
    pulled = pull(client, "money_categories")[NEW_CAT]
    assert (pulled["hidden"], pulled["name"], pulled["_deleted"]) == (True, "Office rent", False)


def test_new_category_arriving_deleted_is_kept_hidden(client):
    push(client, "money_categories", cat(_deleted=True))
    pulled = pull(client, "money_categories")[NEW_CAT]
    assert (pulled["hidden"], pulled["_deleted"]) == (True, False)


# ---- Budgets -------------------------------------------------------------------------------------------------------


def test_month_range():
    assert data.month_range("2026-12") == (date(2026, 12, 1), date(2027, 1, 1))
    assert data.month_range("2026-02") == (date(2026, 2, 1), date(2026, 3, 1))
    assert data.month_range("2028-02") == (date(2028, 2, 1), date(2028, 3, 1))
    with pytest.raises(ValueError):
        data.month_range("2026-13")


def budgets(client, month="2026-11", book="personal"):
    response = client.get(f"/api/money/budgets?month={month}&book={book}")
    assert response.status_code == 200, response.text
    return response.json()


def test_budget_used_counts_only_that_months_expenses_of_that_category(client):
    assert client.put(f"/api/money/budgets/{FOOD}", json={"limit_cents": 30000}).status_code == 200
    put(
        client,
        entry(occurred_on="2026-11-01", amount_cents=100),  # first day: in
        entry(occurred_on="2026-11-30", amount_cents=200),  # last day: in
        entry(occurred_on="2026-12-01", amount_cents=400),  # next month: out
        entry(occurred_on="2026-10-31", amount_cents=800),  # month before: out
        entry(occurred_on="2026-11-10", amount_cents=1600, kind="income"),  # income: out
        entry(occurred_on="2026-11-10", amount_cents=3200, category_id=SALARY),  # other category: out
        entry(occurred_on="2026-11-10", amount_cents=6400, _deleted=True),  # archived: out
        entry(occurred_on="2026-11-11", amount_cents=500, currency="USD"),  # no rate yet: waiting
    )
    assert budgets(client) == [
        {"category_id": FOOD, "book": "personal", "name": "Food", "hidden": False, "month": "2026-11",
         "limit_cents": 30000, "used_cents": 300, "waiting": 1},
    ]  # fmt: skip


def test_budgets_list_only_categories_with_a_limit_in_that_book_by_name_hidden_too(client):
    client.put(f"/api/money/budgets/{FOOD}", json={"limit_cents": 100})
    client.put(f"/api/money/budgets/{START_IDS[8]}", json={"limit_cents": 200})  # Home
    client.put(f"/api/money/budgets/{SOFTWARE}", json={"limit_cents": 300})  # business
    client.put(f"/api/money/budgets/{START_IDS[9]}", json={"limit_cents": 400})
    client.put(f"/api/money/budgets/{START_IDS[9]}", json={"limit_cents": None})  # cleared
    sql("UPDATE money_categories SET hidden = true WHERE id = %s", (START_IDS[8],))
    listed = budgets(client, month="2026-12")
    assert [(b["name"], b["hidden"], b["used_cents"], b["waiting"]) for b in listed] == [
        ("Food", False, 0, 0),
        ("Home", True, 0, 0),
    ]
    assert [b["name"] for b in budgets(client, month="2026-12", book="business")] == ["Software"]


def test_put_budget_sets_clears_and_answers_the_current_month(client):
    put(client, entry(occurred_on=date.today().isoformat(), amount_cents=250))
    response = client.put(f"/api/money/budgets/{FOOD}", json={"limit_cents": 30000})
    assert response.status_code == 200
    body = response.json()
    assert body["month"] == date.today().strftime("%Y-%m")
    assert (body["limit_cents"], body["used_cents"]) == (30000, 250)
    response = client.put(f"/api/money/budgets/{FOOD}", json={"limit_cents": None})
    assert response.status_code == 200 and response.json()["limit_cents"] is None
    assert budgets(client) == []
    assert sql("SELECT limit_cents FROM money_budgets") == [{"limit_cents": None}]  # cleared, not deleted


def test_put_budget_answers_the_month_asked_for(client):
    put(client, entry(occurred_on="2026-03-10", amount_cents=400))
    response = client.put(f"/api/money/budgets/{FOOD}?month=2026-03", json={"limit_cents": 1000})
    assert response.status_code == 200
    body = response.json()
    assert (body["month"], body["limit_cents"], body["used_cents"]) == ("2026-03", 1000, 400)
    assert client.put(f"/api/money/budgets/{FOOD}?month=0000-01", json={"limit_cents": 1000}).status_code == 422


def test_put_budget_unknown_category_is_404(client):
    response = client.put(f"/api/money/budgets/{UNKNOWN}", json={"limit_cents": 100})
    assert response.status_code == 404
    assert sql("SELECT count(*) AS n FROM money_budgets")[0]["n"] == 0


# ---- Totals --------------------------------------------------------------------------------------------------------


def totals(client, query=""):
    response = client.get(f"/api/money/totals{query}")
    assert response.status_code == 200, response.text
    return {b["book"]: b for b in response.json()["books"]}


def seed(client):
    put(
        client,
        entry(book="business", kind="income", category_id=CLIENT_WORK, client_id=CLIENT_A, project_id=PROJECT,
              amount_cents=100000, occurred_on="2026-12-01"),
        entry(book="business", kind="income", category_id=CLIENT_WORK, client_id=CLIENT_B, amount_cents=20000,
              occurred_on="2026-12-31"),
        entry(book="business", kind="expense", category_id=SOFTWARE, client_id=CLIENT_A, project_id=PROJECT,
              amount_cents=3000, occurred_on="2026-12-10"),
        entry(book="business", kind="expense", category_id=None, amount_cents=700, occurred_on="2026-12-11"),
        entry(book="business", kind="transfer", to_book="personal", category_id=None, amount_cents=50000,
              occurred_on="2026-12-15"),
        entry(book="personal", kind="expense", category_id=FOOD, amount_cents=1200, occurred_on="2026-12-15"),
        entry(book="personal", kind="income", category_id=SALARY, client_id=CLIENT_A, amount_cents=9000,
              occurred_on="2027-01-02"),
        entry(book="personal", kind="expense", category_id=FOOD, amount_cents=99999, occurred_on="2026-12-20",
              _deleted=True),
        entry(book="personal", kind="expense", category_id=FOOD, amount_cents=555, currency="XYZ",
              occurred_on="2026-12-20"),
    )  # fmt: skip


def test_totals_per_book_with_transfers_in_both_books(client):
    seed(client)
    t = totals(client)
    biz, home = t["business"], t["personal"]
    assert (biz["income_cents"], biz["expense_cents"]) == (120000, 3700)
    assert (biz["transfer_out_cents"], biz["transfer_in_cents"], biz["waiting"]) == (50000, 0, 0)
    assert (home["income_cents"], home["expense_cents"]) == (9000, 1200)
    assert (home["transfer_out_cents"], home["transfer_in_cents"], home["waiting"]) == (0, 50000, 1)
    assert biz["by_category"] == [
        {"category_id": CLIENT_WORK, "income_cents": 120000, "expense_cents": 0},
        {"category_id": SOFTWARE, "income_cents": 0, "expense_cents": 3000},
        {"category_id": None, "income_cents": 0, "expense_cents": 700},
    ]
    assert biz["by_client"] == [
        {"client_id": CLIENT_A, "income_cents": 100000, "expense_cents": 3000},
        {"client_id": CLIENT_B, "income_cents": 20000, "expense_cents": 0},
    ]
    assert biz["by_project"] == [{"project_id": PROJECT, "income_cents": 100000, "expense_cents": 3000}]
    assert home["by_client"] == [{"client_id": CLIENT_A, "income_cents": 9000, "expense_cents": 0}]
    assert home["by_project"] == []


def test_totals_date_filter_is_inclusive_and_one_book(client):
    seed(client)
    t = totals(client, "?book=business&from=2026-12-10&to=2026-12-31")
    assert list(t) == ["business"]
    assert (t["business"]["income_cents"], t["business"]["expense_cents"]) == (20000, 3700)
    t = totals(client, "?from=2026-12-15&to=2026-12-15")
    assert t["personal"]["transfer_in_cents"] == 50000 and t["personal"]["expense_cents"] == 1200
    t = totals(client, "?to=2026-12-01")
    assert t["business"]["income_cents"] == 100000 and t["personal"]["income_cents"] == 0
    t = totals(client, "?from=2027-01-01")
    assert t["personal"]["income_cents"] == 9000 and t["business"]["income_cents"] == 0


def test_totals_of_an_empty_database_are_zeros(client):
    t = totals(client)
    assert t["business"]["income_cents"] == 0 and t["business"]["by_category"] == []


def test_totals_sums_stay_exact_for_huge_amounts(client):
    put(client, *(entry(amount_cents=1_000_000_000_000) for _ in range(20)))
    assert totals(client)["personal"]["expense_cents"] == 20_000_000_000_000


def party(client, kind, id, query=""):
    response = client.get(f"/api/money/totals/{kind}/{id}{query}")
    assert response.status_code == 200, response.text
    return {b["book"]: b for b in response.json()["books"]}


def test_client_and_project_totals_per_book(client):
    seed(client)
    a = party(client, "clients", CLIENT_A)
    assert a["business"] == {"book": "business", "income_cents": 100000, "expense_cents": 3000, "waiting": 0}
    assert a["personal"] == {"book": "personal", "income_cents": 9000, "expense_cents": 0, "waiting": 0}
    a = party(client, "clients", CLIENT_A, "?from=2026-12-01&to=2026-12-31")
    assert a["personal"]["income_cents"] == 0
    p = party(client, "projects", PROJECT)
    assert (p["business"]["income_cents"], p["business"]["expense_cents"]) == (100000, 3000)


def test_party_waiting_counts_entries_without_a_rate(client):
    put(client, entry(client_id=CLIENT_A, currency="USD", amount_cents=100))
    assert party(client, "clients", CLIENT_A)["personal"] == {
        "book": "personal", "income_cents": 0, "expense_cents": 0, "waiting": 1,
    }  # fmt: skip


@pytest.mark.parametrize("kind", ["clients", "projects"])
def test_party_totals_for_an_unknown_id_are_zeros(client, kind):
    seed(client)
    response = client.get(f"/api/money/totals/{kind}/{UNKNOWN}")
    assert response.status_code == 200
    assert [b["income_cents"] + b["expense_cents"] + b["waiting"] for b in response.json()["books"]] == [0, 0]


# ---- Archive -------------------------------------------------------------------------------------------------------


def test_amount_text_and_titles():
    assert amount_text(1250) == "12.50"
    assert amount_text(5) == "0.05"
    assert amount_text(100) == "1.00"
    assert amount_text(1_000_000_000_000) == "10000000000.00"
    row = {"kind": "expense", "amount_cents": 1250, "currency": "USD", "category_name": "Food",
           "occurred_on": date(2026, 12, 22), "note": "  \n lunch with Ana \nsecond line"}  # fmt: skip
    assert entry_title(row) == "12.50 USD · Food · 2026-12-22 · lunch with Ana"
    assert entry_title({**row, "note": "  "}) == "12.50 USD · Food · 2026-12-22"
    assert entry_title({**row, "kind": "transfer", "category_name": None, "note": ""}) == (
        "12.50 USD · Transfer · 2026-12-22"
    )
    assert entry_title({**row, "category_name": None, "note": ""}) == "12.50 USD · No category · 2026-12-22"


def test_archived_entry_on_the_archive_page_and_restore(client):
    e = entry(amount_cents=1250, currency="USD", note="lunch\nmore", occurred_on="2026-12-22")
    put(client, e)
    put(client, {**e, "_deleted": True, "updated_at": T1})
    t = entry(book="business", kind="transfer", to_book="personal", category_id=None, amount_cents=5)
    put(client, {**t, "_deleted": True})
    response = client.get("/api/archive?type=entry")
    assert response.status_code == 200
    items = {i["id"]: i for i in response.json()}
    assert items[e["id"]]["title"] == "12.50 USD · Food · 2026-12-22 · lunch"
    assert (items[e["id"]]["module"], items[e["id"]]["type"], items[e["id"]]["items"]) == ("money", "entry", 0)
    assert items[t["id"]]["title"] == "0.05 EUR · Transfer · 2026-12-15"
    assert e["id"] in {i["id"] for i in client.get("/api/archive").json()}
    assert client.post(f"/api/archive/money/{e['id']}/restore").json() == {"status": "restored"}
    pulled = pull(client)[e["id"]]
    assert pulled["_deleted"] is False and pulled["updated_at"] != T1  # restored = just edited
    assert {i["id"] for i in client.get("/api/archive?type=entry").json()} == {t["id"]}
    # after the restore the device can edit it again
    assert put(client, {**pulled, "note": "back", "updated_at": later()}) == []


def test_restore_of_an_active_or_unknown_entry_is_404(client):
    e = entry()
    put(client, e)
    assert client.post(f"/api/archive/money/{e['id']}/restore").status_code == 404
    assert client.post(f"/api/archive/money/{UNKNOWN}/restore").status_code == 404


def test_restore_gives_a_waiting_entry_its_rate(client):
    e = entry(currency="USD", amount_cents=100000, occurred_on="2026-12-22")
    put(client, {**e, "_deleted": True})
    sql("INSERT INTO money_rates VALUES ('2026-12-22', 'USD', 1.0823)")
    client.post(f"/api/archive/money/{e['id']}/restore")
    assert pull(client)[e["id"]]["eur_cents"] == 92396


# ---- Bad input: 4xx with a message, never 500 ----------------------------------------------------------------------

BAD = [
    ("GET", "/api/money/budgets?month=2026-12%00&book=personal", None),
    ("GET", "/api/money/budgets?month=2026-12&book=personal%00", None),
    ("GET", "/api/money/budgets?month=0000-00&book=personal", None),
    ("GET", "/api/money/budgets?month=%EF%BF%BF&book=personal", None),
    ("PUT", f"/api/money/budgets/{FOOD}%00", {"limit_cents": 1}),
    ("PUT", f"/api/money/budgets/{FOOD}", {"limit_cents": None, "x": "\x00"}),
    ("PUT", f"/api/money/budgets/{FOOD}", {"limit_cents": 10**30}),
    ("PUT", f"/api/money/budgets/{FOOD}", "null"),
    ("GET", "/api/money/totals?from=2026-12-01%00", None),
    ("GET", "/api/money/totals?from=0000-01-01", None),
    ("GET", "/api/money/totals?to=99999-01-01", None),
    ("GET", "/api/money/totals?book=", None),
    ("GET", f"/api/money/totals/clients/{CLIENT_A}?from=2027-01-01&to=2026-01-01", None),
    ("GET", f"/api/money/totals/clients/{CLIENT_A}%00", None),
    ("GET", f"/api/money/totals/projects/{PROJECT}?from=%00", None),
    ("GET", "/api/money/rates/status?x=%00", None),  # extra parameters are ignored: 200
]


@pytest.mark.parametrize("method,path,body", BAD)
def test_bad_input_is_4xx_with_a_message(client, method, path, body):
    response = client.request(method, path, json=body) if body is not None else client.request(method, path)
    assert response.status_code < 500, response.text
    if response.status_code >= 400:
        assert "detail" in response.json()


@pytest.mark.parametrize(
    "fields",
    [{"note": "a\x00b"}, {"currency": "U\x00D"}, {"occurred_on": "2026-12-\x002"}, {"note": "\udcff"}],
    ids=["nul note", "nul currency", "nul date", "lone surrogate"],
)
def test_bad_entry_text_is_4xx(client, fields):
    body = json.dumps([entry(**fields)]).encode()  # ensure_ascii: NUL and the surrogate travel as \u escapes
    response = client.post("/api/money/money_entries/push", content=body, headers={"Content-Type": "application/json"})
    assert 400 <= response.status_code < 500, response.text
    assert sql("SELECT count(*) AS n FROM money_entries")[0]["n"] == 0


def test_nul_in_a_category_name_is_4xx(client):
    response = client.post("/api/money/money_categories/push", json=[cat(name="Re\x00nt")])
    assert 400 <= response.status_code < 500, response.text


# ---- Database down -------------------------------------------------------------------------------------------------


def test_routes_answer_503_with_the_database_down(monkeypatch):
    from spaternum.main import create_app

    monkeypatch.setenv("DATABASE_URL", "postgresql://nobody@127.0.0.1:1/none")
    monkeypatch.setattr(db, "TIMEOUT", 0.5)
    token = os.environ["API_TOKEN"]
    with TestClient(create_app(), headers={"Authorization": f"Bearer {token}"}) as c:
        for method, path in [
            ("GET", "/api/money/budgets?month=2026-12&book=personal"),
            ("PUT", f"/api/money/budgets/{FOOD}"),
            ("GET", "/api/money/totals"),
            ("GET", f"/api/money/totals/clients/{CLIENT_A}"),
            ("GET", f"/api/money/totals/projects/{PROJECT}"),
            ("GET", "/api/money/rates/status"),
            ("GET", "/api/archive?type=entry"),
        ]:
            response = c.request(method, path, json={"limit_cents": 1} if method == "PUT" else None)
            assert response.status_code == 503, (path, response.text)
