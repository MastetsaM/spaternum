"""Money's ECB rates (planning/specs/money/01-server_spec.md, "ECB rates"): parsing, fetching with a fake get (never the
network), which rate an entry gets (the trigger), the fill, the filler thread and its failure paths, the status route.
"""

import logging
import time
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import psycopg
import pytest
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum.money import rates

FIXTURES = Path(__file__).parent / "fixtures" / "ecb"
RECENT = (FIXTURES / "hist-90d.xml").read_bytes()
FULL = (FIXTURES / "hist.xml").read_bytes()
BASE = "https://ecb.test/stats/eurofxref/"
T0 = "2026-12-23T10:00:00.000Z"
T1 = "2026-12-23T11:00:00.000Z"
FOOD = "00000000-0000-4000-8000-000000000008"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else cur.rowcount


@contextmanager
def connect():
    with psycopg.connect(TEST_URL, row_factory=dict_row) as conn:
        yield conn


@pytest.fixture(autouse=True)
def empty():
    sql("TRUNCATE money_entries, money_invoices, money_budgets, money_rates")
    rates.reset_status()
    yield
    sql("TRUNCATE money_entries, money_invoices, money_budgets, money_rates")
    rates.reset_status()


def fake_get(files: dict[str, bytes], calls: list | None = None):
    def get(url: str) -> bytes:
        if calls is not None:
            calls.append(url)
        for name, body in files.items():
            if url.endswith("/" + name):
                return body
        raise OSError(f"404 {url}")

    return get


def failing_get(exc: Exception):
    def get(url: str) -> bytes:
        raise exc

    return get


def load(xml: bytes = RECENT) -> int:
    with connect() as conn:
        return rates.fetch(fake_get({"eurofxref-hist-90d.xml": xml}), BASE, conn=conn)


def add_rate(day: str, currency: str, rate: str):
    sql("INSERT INTO money_rates (day, currency, rate) VALUES (%s, %s, %s)", (day, currency, Decimal(rate)))


def insert(occurred_on="2026-12-22", currency="USD", amount_cents=100000, **fields) -> str:
    """An entry as a push would write it (the server-owned columns left out)."""
    id = fields.pop("id", str(uuid.uuid4()))
    row = {
        "id": id, "book": "personal", "kind": "expense", "occurred_on": occurred_on, "amount_cents": amount_cents,
        "currency": currency, "category_id": FOOD, "note": "", "created_at": T0, "updated_at": T0, "archived_at": None,
        **fields,
    }  # fmt: skip
    cols = ", ".join(row)
    values = ", ".join(f"%({c})s" for c in row)
    sql(f"INSERT INTO money_entries ({cols}, seq) VALUES ({values}, nextval('money_entries_seq'))", row)
    return id


def value(id: str) -> tuple:
    r = sql("SELECT eur_rate::text AS rate, rate_on, eur_cents FROM money_entries WHERE id = %s", (id,))[0]
    return r["rate"], (r["rate_on"].isoformat() if r["rate_on"] else None), r["eur_cents"]


WAITING = (None, None, None)


# ---- parse -----------------------------------------------------------------------------------------------------------


def test_parse_reads_the_fixture_exactly():
    days = rates.parse(RECENT)
    assert sorted(days) == [date(2026, 12, d) for d in (17, 18, 21, 22, 23, 24, 28)]
    assert days[date(2026, 12, 22)] == {"USD": Decimal("1.0823"), "JPY": Decimal("161.42"), "GBP": Decimal("0.82960")}
    assert str(days[date(2026, 12, 22)]["GBP"]) == "0.82960"  # the exact text, not a float


def test_parse_skips_bad_days_and_rates(caplog):
    caplog.set_level(logging.WARNING)
    days = rates.parse((FIXTURES / "bad-parts.xml").read_bytes())
    assert days == {date(2026, 12, 22): {"USD": Decimal("1.0823")}}
    assert "skipped" in caplog.text


@pytest.mark.parametrize(
    "body",
    [
        b"",
        b"not xml at all",
        b"<html><body>Service unavailable</body></html>",
        (FIXTURES / "no-days.xml").read_bytes(),
        RECENT[: len(RECENT) // 2],  # cut off mid-download
        b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>',
        b"\x00\x01\x02",
    ],
    ids=["empty", "text", "html", "no days", "truncated", "doctype", "binary"],
)
def test_parse_raises_on_a_file_without_days(body):
    with pytest.raises(ValueError):
        rates.parse(body)


# ---- fetch -----------------------------------------------------------------------------------------------------------


def test_fetch_stores_the_fixture():
    calls = []
    with connect() as conn:
        assert rates.fetch(fake_get({"eurofxref-hist-90d.xml": RECENT}, calls), BASE, conn=conn) == 7
    assert calls == [BASE + "eurofxref-hist-90d.xml"]
    assert sql("SELECT count(*) AS n FROM money_rates")[0]["n"] == 21
    assert sql("SELECT rate::text AS r FROM money_rates WHERE day = '2026-12-22' AND currency = 'GBP'")[0]["r"] == "0.82960"
    st = rates.status()
    assert st.last_error is None and st.last_attempt_at is not None


def test_fetch_full_file_and_again_is_idempotent():
    calls = []
    get = fake_get({"eurofxref-hist.xml": FULL}, calls)
    with connect() as conn:
        assert rates.fetch(get, BASE.rstrip("/"), full=True, conn=conn) == 4
        assert rates.fetch(get, BASE, full=True, conn=conn) == 4
    assert calls == [BASE + "eurofxref-hist.xml"] * 2
    assert sql("SELECT count(*) AS n FROM money_rates")[0]["n"] == 8


def test_fetch_without_conn_uses_the_database_url(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_URL)
    assert rates.fetch(fake_get({"eurofxref-hist-90d.xml": RECENT}), BASE) == 7
    assert sql("SELECT count(*) AS n FROM money_rates")[0]["n"] == 21


@pytest.mark.parametrize(
    "get",
    [
        failing_get(TimeoutError("timed out")),
        failing_get(OSError("HTTP Error 500: Internal Server Error")),
        fake_get({"eurofxref-hist-90d.xml": b"<html>maintenance</html>"}),
        fake_get({"eurofxref-hist-90d.xml": b"garbage\x00bytes"}),
    ],
    ids=["timeout", "http 500", "html", "garbage"],
)
def test_fetch_failure_stores_nothing_and_records_the_error(get):
    with connect() as conn, pytest.raises(Exception):
        rates.fetch(get, BASE, conn=conn)
    assert sql("SELECT count(*) AS n FROM money_rates")[0]["n"] == 0
    st = rates.status()
    assert st.last_error and st.last_attempt_at is not None
    assert "\x00" not in st.last_error


def test_a_later_success_clears_the_error():
    with connect() as conn, pytest.raises(OSError):
        rates.fetch(failing_get(OSError("down")), BASE, conn=conn)
    assert rates.status().last_error == "OSError: down"
    load()
    assert rates.status().last_error is None


def test_http_get_refuses_plain_http_and_other_schemes():
    for url in ["http://www.ecb.europa.eu/x.xml", "file:///etc/passwd", "ftp://x/y"]:
        with pytest.raises(ValueError):
            rates.http_get(url)



def test_redirect_to_plain_http_is_refused_before_it_is_followed():
    import urllib.request

    handler = rates.HttpsOnlyRedirects()
    req = urllib.request.Request("https://www.ecb.europa.eu/x.xml")
    with pytest.raises(ValueError):
        handler.redirect_request(req, None, 302, "Found", {}, "http://www.ecb.europa.eu/x.xml")
    assert handler.redirect_request(req, None, 302, "Found", {}, "https://other.example/x.xml") is not None


def test_rates_below_min_rate_are_skipped_and_ignored_by_the_lookup():
    with pytest.raises(ValueError):
        rates.parse(b'<x><Cube time="2026-12-22"><Cube currency="USD" rate="0.0009"/></Cube></x>')
    add_rate("2026-12-22", "USD", "0.0009")
    assert value(insert(occurred_on="2026-12-22", amount_cents=100)) == (None, None, None)

# ---- Pure rules: when to fetch -----------------------------------------------------------------------------------------

NOW = datetime(2026, 12, 23, 12, 0, tzinfo=timezone.utc)


def test_fetch_due_hourly_after_success_ten_minutes_after_failure():
    assert rates.fetch_due(NOW, rates.Status())
    ok = rates.Status(last_attempt_at=NOW - timedelta(minutes=59))
    assert not rates.fetch_due(NOW, ok)
    assert rates.fetch_due(NOW, rates.Status(last_attempt_at=NOW - timedelta(hours=1)))
    failed = rates.Status(last_attempt_at=NOW - timedelta(minutes=9), last_error="x")
    assert not rates.fetch_due(NOW, failed)
    assert rates.fetch_due(NOW, rates.Status(last_attempt_at=NOW - timedelta(minutes=10), last_error="x"))


def test_needs_full_only_for_old_entries_before_the_cache_once_a_day():
    today = date(2026, 12, 23)
    st = rates.Status()
    old = today - timedelta(days=86)
    assert rates.needs_full(old, date(2026, 10, 1), today, st, NOW)
    assert rates.needs_full(old, None, today, st, NOW)  # empty cache
    assert not rates.needs_full(today - timedelta(days=85), None, today, st, NOW)  # not more than 85 days
    assert not rates.needs_full(old, old, today, st, NOW)  # the cache already covers it
    recent_full = rates.Status(last_full_at=NOW - timedelta(hours=23))
    assert not rates.needs_full(old, None, today, recent_full, NOW)
    assert rates.needs_full(old, None, today, rates.Status(last_full_at=NOW - timedelta(hours=24)), NOW)


# ---- The trigger: which rate an entry gets --------------------------------------------------------------------------


def test_euro_entry_gets_rate_one_at_once():
    id = insert(currency="EUR", amount_cents=1234, occurred_on="2030-01-01")
    assert value(id) == ("1", "2030-01-01", 1234)


def test_entry_on_a_day_with_a_rate_gets_it():
    load()
    id = insert(occurred_on="2026-12-22", amount_cents=100000)
    assert value(id) == ("1.0823", "2026-12-22", 92396)  # 100000 / 1.0823 = 92396.04


def test_saturday_waits_until_a_later_day_is_cached_then_gets_fridays():
    add_rate("2026-12-18", "USD", "1.0800")  # Friday is the newest day cached
    saturday = insert(occurred_on="2026-12-19")
    assert value(saturday) == WAITING  # Monday's file isn't out yet: Friday's rate isn't final
    load()
    with connect() as conn:
        assert rates.fill(conn) == 1
    assert value(saturday) == ("1.0800", "2026-12-18", 92593)


def test_holiday_gap_gets_the_last_day_before_it():
    load()
    christmas = insert(occurred_on="2026-12-26", currency="GBP", amount_cents=1000)
    assert value(christmas) == ("0.83050", "2026-12-24", 1204)  # 1000 / 0.8305 = 1204.09


def test_after_the_last_cached_day_waits():
    load()
    assert value(insert(occurred_on="2026-12-29")) == WAITING
    assert value(insert(occurred_on="2027-03-01")) == WAITING


def test_a_currency_the_ecb_does_not_quote_waits():
    load()
    assert value(insert(currency="XYZ")) == WAITING


def test_seven_day_limit():
    add_rate("2026-12-01", "SEK", "11.5")
    add_rate("2026-12-20", "USD", "1.1")  # a later day is cached: the lookups below are final
    assert value(insert(occurred_on="2026-12-08", currency="SEK", amount_cents=1150)) == ("11.5", "2026-12-01", 100)
    assert value(insert(occurred_on="2026-12-09", currency="SEK")) == WAITING  # 8 days old: too old


def test_a_rate_too_small_to_use_is_ignored():
    add_rate("2026-12-01", "ABC", "0.00001")
    add_rate("2026-12-02", "USD", "1.1")
    id = insert(occurred_on="2026-12-01", currency="ABC", amount_cents=1_000_000_000_000)
    assert value(id) == WAITING  # no overflow, no 500


@pytest.mark.parametrize(
    "amount,rate,expected",
    [
        (100000, "1.0823", 92396),
        (5, "2", 3),  # 2.5: half away from zero (not 2, as banker's rounding would)
        (3, "2", 2),  # 1.5
        (1, "2", 1),  # 0.5
        (1, "3", 0),
        (1, "1.5", 1),  # 0.666...
        (161, "161.0", 1),
        (80, "161.42", 0),  # 0.4956
        (81, "161.42", 1),  # 0.5018
        (1_000_000_000_000, "0.001", 1_000_000_000_000_000),  # the largest: under 2^53
        (1_000_000_000_000, "1000000000", 1000),
        (12345, "0.82960", 14881),
    ],
)
def test_rounding(amount, rate, expected):
    add_rate("2026-12-22", "USD", rate)
    id = insert(occurred_on="2026-12-22", amount_cents=amount)
    assert value(id)[2] == expected
    exact = (Decimal(amount) / Decimal(rate)).quantize(Decimal(1), rounding=ROUND_HALF_UP)
    assert int(exact) == expected  # the same as exact decimal arithmetic


def test_changing_amount_currency_or_date_recomputes():
    load()
    id = insert(occurred_on="2026-12-22", amount_cents=100000)
    sql("UPDATE money_entries SET amount_cents = 200000 WHERE id = %s", (id,))
    assert value(id) == ("1.0823", "2026-12-22", 184792)
    sql("UPDATE money_entries SET occurred_on = '2026-12-21' WHERE id = %s", (id,))
    assert value(id) == ("1.0815", "2026-12-21", 184928)
    sql("UPDATE money_entries SET currency = 'JPY' WHERE id = %s", (id,))
    assert value(id) == ("161.30", "2026-12-21", 1240)
    sql("UPDATE money_entries SET currency = 'XYZ' WHERE id = %s", (id,))
    assert value(id) == WAITING
    sql("UPDATE money_entries SET currency = 'EUR' WHERE id = %s", (id,))
    assert value(id) == ("1", "2026-12-21", 200000)


def test_changing_only_the_note_keeps_the_rate_even_if_the_cache_changed():
    load()
    id = insert(occurred_on="2026-12-22")
    sql("UPDATE money_rates SET rate = 2 WHERE day = '2026-12-22' AND currency = 'USD'")
    sql("UPDATE money_entries SET note = 'changed', seq = nextval('money_entries_seq') WHERE id = %s", (id,))
    assert value(id) == ("1.0823", "2026-12-22", 92396)  # old totals don't move


def test_trigger_never_touches_updated_at():
    load()
    id = insert(occurred_on="2026-12-22")
    before = sql("SELECT updated_at FROM money_entries WHERE id = %s", (id,))[0]["updated_at"]
    sql("UPDATE money_entries SET amount_cents = 5 WHERE id = %s", (id,))
    assert sql("SELECT updated_at FROM money_entries WHERE id = %s", (id,))[0]["updated_at"] == before


# ---- fill ------------------------------------------------------------------------------------------------------------


def test_fill_fills_waiting_rows_moves_only_their_seq_never_updated_at():
    usd = insert(occurred_on="2026-12-22")
    xyz = insert(currency="XYZ")
    future = insert(occurred_on="2027-01-05")
    eur = insert(currency="EUR")
    archived = insert(archived_at=T0)
    before = {r["id"]: r for r in sql("SELECT id::text, seq, updated_at FROM money_entries")}
    with connect() as conn:
        assert rates.fill(conn) == 0  # nothing cached yet: no row moves
    assert {r["id"]: r for r in sql("SELECT id::text, seq, updated_at FROM money_entries")} == before
    load()
    with connect() as conn:
        assert rates.fill(conn) == 1
    after = {r["id"]: r for r in sql("SELECT id::text, seq, updated_at FROM money_entries")}
    assert after[usd]["seq"] > before[usd]["seq"]
    for other in (xyz, future, eur, archived):
        assert after[other]["seq"] == before[other]["seq"]
    assert all(after[i]["updated_at"] == before[i]["updated_at"] for i in after)
    assert value(usd) == ("1.0823", "2026-12-22", 92396)
    assert value(archived) == WAITING  # archived rows aren't filled (restore fills them)
    with connect() as conn:
        assert rates.fill(conn) == 0  # done: nothing moves again


# ---- Invoices (11-server2_spec, "Rates") ---------------------------------------------------------------------------


def insert_invoice(**fields):
    row = {"occurred_on": "2026-12-22", "currency": "USD", "archived_at": None, **fields}
    return sql(
        "INSERT INTO money_invoices (id, book, number, client_id, amount_cents, currency, occurred_on, due_on, updated_at,"
        " archived_at) VALUES (gen_random_uuid(), 'business', gen_random_uuid()::text, gen_random_uuid(), 100000,"
        f" %(currency)s, %(occurred_on)s, %(occurred_on)s, '{T0}', %(archived_at)s) RETURNING id",
        row,
    )[0]["id"]


def invoice_value(id):
    row = sql("SELECT eur_rate::text, rate_on::text, eur_cents, updated_at FROM money_invoices WHERE id = %s", (id,))[0]
    assert row["updated_at"] == datetime.fromisoformat(T0)
    return row["eur_rate"], row["rate_on"], row["eur_cents"]


def test_fill_fills_waiting_invoices_and_keeps_their_updated_at():
    usd, xyz, archived = insert_invoice(), insert_invoice(currency="XYZ"), insert_invoice(archived_at=T0)
    entry = insert(occurred_on="2026-12-22")
    load()
    with connect() as conn:
        assert rates.fill(conn) == 2
    assert invoice_value(usd) == ("1.0823", "2026-12-22", 92396)
    assert value(entry)[2] == 92396
    assert invoice_value(xyz) == invoice_value(archived) == WAITING
    with connect() as conn:
        assert rates.fill(conn) == 0


def test_round_fetches_when_only_an_invoice_waits(client):
    id = insert_invoice()
    assert client.get("/api/money/rates/status").json()["waiting"] == 0  # the status counts entries only
    calls = []
    filler(fake_get({"eurofxref-hist-90d.xml": RECENT}, calls)).round()
    assert calls == [BASE + "eurofxref-hist-90d.xml"]
    assert invoice_value(id)[2] == 92396


def test_round_never_fetches_for_a_euro_archived_or_future_invoice():
    insert_invoice(currency="EUR")
    insert_invoice(archived_at=T0)
    insert_invoice(occurred_on=(date.today() + timedelta(days=3)).isoformat())
    calls = []
    filler(fake_get({}, calls)).round()
    assert calls == []


# ---- Through the API: a push never waits for a rate ---------------------------------------------------------------


def doc(**fields):
    base = {
        "id": str(uuid.uuid4()), "book": "personal", "kind": "expense", "to_book": None, "occurred_on": "2026-12-22",
        "amount_cents": 100000, "currency": "USD", "category_id": FOOD, "note": "", "client_id": None,
        "project_id": None, "eur_rate": None, "rate_on": None, "eur_cents": None, "created_at": T0, "updated_at": T0,
        "_deleted": False,
    }  # fmt: skip
    return {**base, **fields}


def pull(client, seq=0):
    body = client.get(f"/api/money/money_entries/pull?seq={seq}&limit=1000").json()
    return {d["id"]: d for d in body["documents"]}, body["checkpoint"]["seq"]


def test_push_without_a_rate_succeeds_and_pulls_with_it_after_fill(client):
    d = doc()
    response = client.post("/api/money/money_entries/push", json=[d])
    assert response.status_code == 200 and response.json() == []
    docs, seq = pull(client)
    assert (docs[d["id"]]["eur_rate"], docs[d["id"]]["eur_cents"]) == (None, None)
    load()
    with connect() as conn:
        rates.fill(conn)
    docs, _ = pull(client, seq)
    assert docs[d["id"]]["eur_rate"] == "1.0823"
    assert docs[d["id"]]["rate_on"] == "2026-12-22"
    assert docs[d["id"]]["eur_cents"] == 92396
    assert docs[d["id"]]["updated_at"] == T0


def test_push_cannot_set_the_euro_value_and_note_edit_keeps_it(client):
    load()
    d = doc(eur_rate="9", rate_on="2026-01-01", eur_cents=1)
    client.post("/api/money/money_entries/push", json=[d])
    assert value(d["id"]) == ("1.0823", "2026-12-22", 92396)
    edited = {**d, "note": "edited", "eur_rate": "5", "eur_cents": 7, "updated_at": T1}
    assert client.post("/api/money/money_entries/push", json=[edited]).json() == []
    assert value(d["id"]) == ("1.0823", "2026-12-22", 92396)
    amount = {**edited, "amount_cents": 200000, "updated_at": "2026-12-23T12:00:00.000Z"}
    client.post("/api/money/money_entries/push", json=[amount])
    assert value(d["id"])[2] == 184792


def test_rate_status_route(client):
    assert client.get("/api/money/rates/status").json() == {
        "latest_day": None, "last_attempt_at": None, "last_error": None, "waiting": 0,
    }  # fmt: skip
    insert(currency="XYZ")
    insert(currency="EUR")
    insert(currency="USD", archived_at=T0)
    load()
    with connect() as conn, pytest.raises(OSError):
        rates.fetch(failing_get(OSError("HTTP Error 503")), BASE, conn=conn)
    body = client.get("/api/money/rates/status").json()
    assert body["latest_day"] == "2026-12-28"
    assert body["last_error"] == "OSError: HTTP Error 503"
    assert body["last_attempt_at"] is not None
    assert body["waiting"] == 1


# ---- The filler: rounds and the thread ------------------------------------------------------------------------------


def filler(get, base=BASE):
    return rates.Filler(connect, get=get, base_url=lambda: base)


def test_round_fetches_when_something_waits_then_fills():
    id = insert(occurred_on="2026-12-22")
    calls = []
    f = filler(fake_get({"eurofxref-hist-90d.xml": RECENT}, calls))
    f.round()
    assert calls == [BASE + "eurofxref-hist-90d.xml"]
    assert value(id)[2] == 92396
    f.round()
    assert len(calls) == 1  # nothing waits any more (and not due anyway)


def test_round_never_fetches_when_nothing_waits_or_only_future_entries():
    insert(currency="EUR")
    insert(occurred_on=(date.today() + timedelta(days=3)).isoformat())
    calls = []
    filler(fake_get({}, calls)).round()
    assert calls == []


def test_round_with_base_empty_never_fetches_but_still_fills():
    id = insert(occurred_on="2026-12-22")
    load()  # rates arrived some other way; the entry still waits (cached after it was saved)
    assert value(id) == WAITING
    calls = []
    filler(fake_get({}, calls), base="").round()
    assert calls == []
    assert value(id)[2] == 92396


def test_round_fetches_the_full_file_for_old_entries():
    old = (date.today() - timedelta(days=200)).isoformat()
    insert(occurred_on=old)
    calls = []
    filler(fake_get({"eurofxref-hist.xml": FULL}, calls)).round()
    assert calls == [BASE + "eurofxref-hist.xml"]


def test_round_survives_a_failing_fetch_logs_once_and_waits_ten_minutes(caplog):
    caplog.set_level(logging.WARNING)
    id = insert(occurred_on="2026-12-22")
    calls = []

    def down(url):
        calls.append(url)
        raise TimeoutError("timed out")

    f = filler(down)
    f.round()  # never raises
    f.round()
    assert len(calls) == 1  # the second round is within 10 minutes: no retry
    assert value(id) == WAITING
    assert rates.status().last_error == "TimeoutError: timed out"
    # ten minutes later: tried again, same failure, not logged again
    st = rates.status()
    with rates._status_lock:
        rates._status.last_attempt_at = st.last_attempt_at - timedelta(minutes=10)
    f.round()
    assert len(calls) == 2
    assert caplog.text.count("ECB rates fetch failed") == 1


def test_round_survives_the_database_down_and_logs_once(caplog):
    caplog.set_level(logging.WARNING)

    @contextmanager
    def down():
        raise psycopg.OperationalError("connection refused")
        yield

    f = rates.Filler(down, get=fake_get({}), base_url=lambda: BASE)
    f.round()
    f.round()
    assert caplog.text.count("money rates round failed") == 1
    f.connect = connect
    f.round()  # back up: works, and a later failure would be logged again
    assert f.failing is None


def test_thread_runs_rounds_and_stops_within_a_second(monkeypatch):
    monkeypatch.setattr(rates, "INTERVAL", 0.05)
    id = insert(occurred_on="2026-12-22")
    f = filler(fake_get({"eurofxref-hist-90d.xml": RECENT}))
    f.start()
    try:
        deadline = time.monotonic() + 5
        while value(id) == WAITING and time.monotonic() < deadline:
            time.sleep(0.05)
        assert value(id)[2] == 92396
    finally:
        started = time.monotonic()
        f.stop()
    assert time.monotonic() - started < 1.5
    assert not f.thread.is_alive()


def test_thread_keeps_running_when_every_round_fails(monkeypatch):
    monkeypatch.setattr(rates, "INTERVAL", 0.02)
    rounds = []

    @contextmanager
    def down():
        rounds.append(1)
        raise psycopg.OperationalError("down")
        yield

    f = rates.Filler(down, get=fake_get({}), base_url=lambda: BASE)
    f.start()
    time.sleep(0.3)
    assert f.thread.is_alive()
    f.stop()
    assert 3 <= len(rounds) <= 30  # it waits INTERVAL between rounds: no busy loop


def test_app_starts_and_stops_with_the_filler_and_the_ecb_off(client):
    assert rates.base() == ""
    assert client.get("/api/money/rates/status").status_code == 200
