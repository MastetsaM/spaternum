"""Security and bug hunt on Money part 1 (sync push abuse, ECB parsing, budgets/totals input, auth).

Tests named test_bug_* fail on ca3b092 and show a bug; the others pin behaviour that was checked and found sound.
No network: the ECB parser is fed bytes directly.
"""

import dataclasses
import uuid

import pytest
from fastapi.testclient import TestClient

from money_test import FOOD, SOFTWARE, T0, T1, T2, entry, pull, push, put, sql  # noqa: F401
from money_test import empty  # noqa: F401  (autouse: clean money tables around each test)
from spaternum.money import rates


def safe_client(app):
    """A client that turns an unhandled server error into a 500 answer instead of raising in the test."""
    import os

    return TestClient(app, headers={"Authorization": f"Bearer {os.environ['API_TOKEN']}"}, raise_server_exceptions=False)


# ---- Sync push abuse -----------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "stamp",
    [
        "9999-12-31T23:00:00-12:00",  # year 10000 in UTC
        "0001-01-01T00:30:00+14:00",  # year 0 (1 BC) in UTC
    ],
)
@pytest.mark.parametrize("field", ["updated_at", "created_at"])
def test_timestamp_outside_python_range_after_utc_never_breaks_a_pull(app, db, field, stamp):
    """A push whose timestamp is a valid ISO date but falls outside year 1..9999 once moved to UTC is stored by
    Postgres; every later pull of the table then fails reading it back (500), so no device can sync again.
    The push should answer 422 (or the pull still work)."""
    with safe_client(app) as c:
        doc = entry(**{field: stamp})
        pushed = c.post("/api/money/money_entries/push", json=[doc])
        if pushed.status_code == 422:
            return  # refused at the door: fine
        assert pushed.status_code == 200, pushed.text
        pulled = c.get("/api/money/money_entries/pull?seq=0&limit=1000")
        assert pulled.status_code == 200, f"pull broken after pushing {field}={stamp}: {pulled.status_code}"


@pytest.mark.parametrize("stamp", ["2099-01-01T00:00:00.000Z", "1970-01-01T00:00:00.000Z", "0001-01-01T00:30:00+14:00"])
def test_out_of_range_timestamps_are_stored_as_server_time_and_sent_back(client, stamp):
    """Never stored, never a 422 that would stall the device's queue: server time instead, the row sent back."""
    doc = entry(created_at=stamp, updated_at=stamp, note="kept")
    back = put(client, doc)
    assert [b["id"] for b in back] == [doc["id"]] and back[0]["note"] == "kept"
    row = sql("SELECT created_at, updated_at, now() - updated_at < interval '1 minute' AS fresh FROM money_entries")[0]
    assert row["fresh"] and back[0]["updated_at"] != stamp
    assert put(client, {**doc, "note": "again", "updated_at": back[0]["updated_at"]}) == [back[0]]  # not newer


def test_archived_entry_contents_never_change_through_a_deleted_push(client):
    """'Archived = locked': entry_is_locked lets any _deleted push through ("archiving again is fine"), but the
    upsert then writes every field, so a device can rewrite an archived entry's amount, book, currency or note."""
    doc = entry(amount_cents=1000, note="lunch")
    put(client, doc)
    put(client, {**doc, "_deleted": True, "updated_at": T1})
    put(client, {**doc, "_deleted": True, "updated_at": T2, "amount_cents": 999_999, "note": "changed", "book": "business",
                 "category_id": SOFTWARE})  # fmt: skip
    row = sql("SELECT amount_cents, note, book, archived_at FROM money_entries WHERE id = %s", (doc["id"],))[0]
    assert row["archived_at"] is not None
    assert (row["amount_cents"], row["note"], row["book"]) == (1000, "lunch", "personal")


def test_budget_never_counts_an_entry_of_the_other_book_with_a_foreign_category(client):
    """The server takes an entry whose category belongs to the other book (only the client checks it), and the
    budget query joins on category_id alone: a Personal expense shows as used in a Business budget."""
    client.put(f"/api/money/budgets/{SOFTWARE}", json={"limit_cents": 10_000})
    put(client, entry(book="personal", kind="expense", category_id=SOFTWARE, amount_cents=5000, occurred_on="2026-12-10"))
    budget = client.get("/api/money/budgets?month=2026-12&book=business").json()
    assert budget[0]["used_cents"] == 0


def test_foreign_category_is_dropped_and_sent_back_unknown_one_kept(client):
    foreign = entry(book="personal", category_id=SOFTWARE)
    back = put(client, foreign)
    assert [(b["id"], b["category_id"]) for b in back] == [(foreign["id"], None)]
    unknown = entry(category_id=str(uuid.uuid4()))  # its category may still be on its way
    assert put(client, unknown) == []
    # a row stored before the push dropped it still counts as no category in the totals
    sql("UPDATE money_entries SET category_id = %s WHERE id = %s", (SOFTWARE, foreign["id"]))
    personal = {b["book"]: b for b in client.get("/api/money/totals").json()["books"]}["personal"]
    assert SOFTWARE not in {c["category_id"] for c in personal["by_category"]}


def test_server_owned_fields_in_a_push_are_ignored(client):
    doc = entry(currency="USD", eur_rate="0.000001", rate_on="2026-12-15", eur_cents=123456789, archived_at=T0, seq=1)
    put(client, doc)
    row = sql("SELECT eur_rate, rate_on, eur_cents, archived_at FROM money_entries WHERE id = %s", (doc["id"],))[0]
    assert (row["eur_rate"], row["rate_on"], row["eur_cents"], row["archived_at"]) == (None, None, None, None)


@pytest.mark.parametrize(
    "fields",
    [
        {"amount_cents": 1.5}, {"amount_cents": 10.0}, {"amount_cents": "10"}, {"amount_cents": True},
        {"amount_cents": 0}, {"amount_cents": -5}, {"amount_cents": 10**12 + 1}, {"amount_cents": 10**30},
        {"currency": "usd"}, {"currency": "US"}, {"currency": "USDT"}, {"currency": "EUR "}, {"currency": "ÉUR"},
        {"occurred_on": "2026-02-30"}, {"occurred_on": "0000-01-01"}, {"occurred_on": "2026-12-15T00:00:00"},
        {"occurred_on": 20261215}, {"note": "a\u0000b"}, {"note": "x" * 2001}, {"book": "other"},
        {"kind": "transfer", "to_book": "personal", "book": "personal", "category_id": None},
        {"kind": "transfer", "to_book": "business", "category_id": FOOD},
        {"kind": "expense", "to_book": "business"},
    ],
)  # fmt: skip
def test_bad_entry_fields_are_422_never_500(app, db, fields):
    with safe_client(app) as c:
        assert c.post("/api/money/money_entries/push", json=[entry(**fields)]).status_code == 422


def test_lone_surrogate_in_note_is_422(app, db):
    body = '[{"id":"%s","book":"personal","kind":"expense","occurred_on":"2026-12-15","amount_cents":1,' \
           '"currency":"EUR","note":"\\udcff","created_at":"%s","updated_at":"%s"}]' % (uuid.uuid4(), T0, T0)  # fmt: skip
    with safe_client(app) as c:
        r = c.post("/api/money/money_entries/push", content=body, headers={"Content-Type": "application/json"})
        assert r.status_code == 422


def test_category_cannot_be_deleted_or_moved_by_push(client):
    cat = sql("SELECT * FROM money_categories WHERE id = %s", (FOOD,))[0]
    doc = {"id": FOOD, "book": "personal", "name": cat["name"], "hidden": False, "created_at": T0,
           "updated_at": "2099-01-01T00:00:00.000Z"}  # fmt: skip
    push(client, "money_categories", {**doc, "_deleted": True})
    push(client, "money_categories", {**doc, "book": "business"})
    row = sql("SELECT book, archived_at FROM money_categories WHERE id = %s", (FOOD,))[0]
    assert (row["book"], row["archived_at"]) == ("personal", None)


def test_duplicate_ids_in_one_push_do_not_500(client):
    doc = entry()
    conflicts = put(client, doc, {**doc, "amount_cents": 2000}, {**doc, "amount_cents": 3000, "updated_at": T1})
    assert len(conflicts) == 1
    assert sql("SELECT amount_cents FROM money_entries")[0]["amount_cents"] == 3000


# ---- ECB parsing ---------------------------------------------------------------------------------------------------

NS = "http://www.ecb.int/vocabulary/2002-08-01/eurofxref"


def ecb(rates_xml: str, prolog: str = "") -> str:
    return (
        f'<?xml version="1.0" encoding="UTF-8"?>{prolog}<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/'
        f'2002-08-01" xmlns="{NS}"><Cube><Cube time="2026-12-21">{rates_xml}</Cube></Cube></gesmes:Envelope>'
    )


def test_bug_doctype_in_a_utf16_ecb_file_is_not_refused():
    """parse() refuses a DOCTYPE by looking for the ASCII bytes b"<!DOCTYPE"; the same file in UTF-16 (expat reads
    it fine) slips past the check, and its entities are expanded. Spec: a DOCTYPE is refused."""
    text = ecb('<Cube currency="USD" rate="&r;"/>', '<!DOCTYPE x [<!ENTITY r "1.0823">]>')
    xml = text.replace('encoding="UTF-8"', 'encoding="UTF-16"').encode("utf-16")
    with pytest.raises(ValueError):
        rates.parse(xml)


@pytest.mark.parametrize(
    "rate", ["0", "-1.2", "NaN", "Infinity", "1e3", "0.00001", "1000000001", " 1.1", "1,1", "١٫٢"]
)
def test_bad_ecb_rates_are_skipped(rate):
    with pytest.raises(ValueError):  # the only rate skipped -> no usable day -> ValueError
        rates.parse(ecb(f'<Cube currency="USD" rate="{rate}"/>').encode())


def test_billion_laughs_and_xxe_are_refused():
    laughs = '<!DOCTYPE l [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>'
    xxe = '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>'
    for prolog in (laughs, xxe):
        with pytest.raises(ValueError):
            rates.parse(ecb('<Cube currency="USD" rate="1.1"/>', prolog).encode())


def test_wrong_namespace_still_reads_only_cube_elements():
    days = rates.parse(ecb('<Cube currency="USD" rate="1.1"/><Other currency="GBP" rate="0.8"/>').encode())
    assert list(days.values())[0] == {"USD": rates.Decimal("1.1")}


def test_filler_round_survives_any_failing_fetcher(db):
    import contextlib

    import psycopg
    from psycopg.rows import dict_row

    from conftest import TEST_URL

    put_sql = (
        "INSERT INTO money_entries (id, book, kind, occurred_on, amount_cents, currency, note, created_at, updated_at,"
        " seq) VALUES (gen_random_uuid(), 'personal', 'expense', '2026-12-01', 100, 'USD', '', now(), now(),"
        " nextval('money_entries_seq'))"
    )
    sql(put_sql)

    def connect():
        return psycopg.connect(TEST_URL, row_factory=dict_row)

    for bad in (lambda url: None, lambda url: b"\xff\xfe\x00", lambda url: 1 / 0, lambda url: b"<a/>" * 10**6):
        rates.reset_status()
        filler = rates.Filler(connect, get=bad, base_url=lambda: "https://ecb.invalid/")
        filler.round()  # never raises
        assert rates.status().last_error

    def broken_db():
        raise RuntimeError("down")

    rates.Filler(broken_db, get=lambda u: b"", base_url=lambda: "x").round()
    del contextlib


# ---- Budgets / totals input ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("month", ["9999-12", "0000-01"])
def test_bug_budget_month_at_the_edge_of_the_calendar_answers_500(app, db, month):
    """The month pattern ^\\d{4}-(0[1-9]|1[0-2])$ lets 9999-12 and 0000-01 through; month_range then builds
    date(10000, 1, 1) / date(0, 1, 1), a ValueError -> 500. Spec: every bad input is 4xx."""
    with safe_client(app) as c:
        r = c.get(f"/api/money/budgets?month={month}&book=business")
        assert r.status_code in (200, 422), r.status_code


@pytest.mark.parametrize(
    "query",
    [
        "from=2026-12-31&to=2026-12-01", "from=2026-13-01", "to=2026-02-30", "from=0000-01-01", "book=other",
        "from=2026-1-1", "from=0001-01-01&to=9999-12-31", "from=2026-12-01T00:00:00",
    ],
)  # fmt: skip
@pytest.mark.parametrize("path", ["/api/money/totals", f"/api/money/totals/clients/{uuid.uuid4()}",
                                  f"/api/money/totals/projects/{uuid.uuid4()}"])  # fmt: skip
def test_totals_bad_query_is_4xx_never_500(app, db, path, query):
    with safe_client(app) as c:
        assert c.get(f"{path}?{query}").status_code < 500


@pytest.mark.parametrize("query", ["seq=99999999999999999999", "seq=-1", "limit=0", "limit=100000", "seq=abc"])
def test_pull_bad_query_is_never_500(app, db, query):
    with safe_client(app) as c:
        assert c.get(f"/api/money/money_entries/pull?{query}").status_code < 500


def test_transfer_counted_in_both_books_but_never_as_income_or_expense(client):
    put(client, entry(book="business", kind="transfer", to_book="personal", category_id=None, amount_cents=777))
    books = {b["book"]: b for b in client.get("/api/money/totals").json()["books"]}
    assert books["business"]["transfer_out_cents"] == 777 and books["personal"]["transfer_in_cents"] == 777
    for b in books.values():
        assert (b["income_cents"], b["expense_cents"]) == (0, 0)


def test_rounding_half_away_from_zero_in_the_trigger(client):
    sql("INSERT INTO money_rates VALUES ('2026-12-15', 'USD', 2)")
    doc = entry(currency="USD", amount_cents=5)  # 2.5 -> 3
    put(client, doc)
    assert sql("SELECT eur_cents FROM money_entries")[0]["eur_cents"] == 3


# ---- Auth ----------------------------------------------------------------------------------------------------------

ROUTES = [
    ("GET", "/api/money/money_entries/pull"), ("POST", "/api/money/money_entries/push"),
    ("GET", "/api/money/money_categories/pull"), ("POST", "/api/money/money_categories/push"),
    ("GET", "/api/money/budgets?month=2026-12&book=business"), ("PUT", f"/api/money/budgets/{FOOD}"),
    ("GET", "/api/money/totals"), ("GET", f"/api/money/totals/clients/{uuid.uuid4()}"),
    ("GET", f"/api/money/totals/projects/{uuid.uuid4()}"), ("GET", "/api/money/rates/status"),
]  # fmt: skip


@pytest.mark.parametrize("method,path", ROUTES)
def test_every_money_route_needs_the_api_token_not_claudes(client, method, path):
    client.app.state.settings = dataclasses.replace(client.app.state.settings, claude_token="claude-secret")
    for header in ("", "Bearer claude-secret", "Bearer ", "bearer " + "x"):
        assert client.request(method, path, headers={"Authorization": header}).status_code == 401
