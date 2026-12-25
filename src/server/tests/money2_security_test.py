"""Attacks on money part 2 (planning/specs/money/11-server2_spec.md): the token, hostile input, the PDF files, the CSV
cells, races on one invoice and the totals. A failing test here is a bug found, named for it."""

import csv
import io
import json
import os
import random
import socket
import threading
import time
import uuid

import httpx
import psycopg
import pytest

from money_invoices_test import (  # noqa: F401 (empty, folder and live are fixtures)
    ACME, CLIENT_WORK, FILE, SALARY, UNKNOWN, URL, add_entry, archive, archive_entry, at_once, create, empty, files,
    folder, get, live, new, ok, pay, pulled_entry, restore, sql,
)  # fmt: skip
from conftest import TEST_URL, later
from spaternum.money import rates

SUBS = "/api/money/money_subscriptions"
ROUTES = [
    ("GET", f"{URL}?book=business"),
    ("POST", URL),
    ("GET", f"{URL}/{UNKNOWN}"),
    ("PATCH", f"{URL}/{UNKNOWN}"),
    ("POST", f"{URL}/{UNKNOWN}/paid"),
    ("POST", f"{URL}/{UNKNOWN}/unpaid"),
    ("POST", f"{URL}/{UNKNOWN}/entry"),
    ("POST", f"{URL}/{UNKNOWN}/archive"),
    ("PUT", f"{URL}/{UNKNOWN}/pdf"),
    ("GET", f"{URL}/{UNKNOWN}/pdf"),
    ("GET", "/api/money/totals/invoices?book=business"),
    ("GET", "/api/money/csv?file=entries&book=business&year=2026"),
    ("GET", f"{SUBS}/pull"),
    ("POST", f"{SUBS}/push"),
]


@pytest.fixture(autouse=True)
def no_subscriptions():
    sql("TRUNCATE money_subscriptions")
    yield
    sql("TRUNCATE money_subscriptions")


def send(client, method, path, body):
    """A JSON body httpx's own encoder would refuse (lone surrogates, infinity), or raw bytes, sent as JSON."""
    content = body if isinstance(body, bytes) else json.dumps(body).encode()
    return client.request(method, path, content=content, headers={"Content-Type": "application/json"})


def is_4xx(response):
    assert 400 <= response.status_code < 500, (response.status_code, response.text[:300])
    assert response.json()["detail"]


# ---- The token -----------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("method, path", ROUTES)
def test_claudes_token_reaches_no_money_route(monkeypatch, db, method, path):
    from fastapi.testclient import TestClient

    from spaternum.main import create_app

    monkeypatch.setenv("CLAUDE_TOKEN", "claude-secret-token-for-tests")
    with TestClient(create_app()) as c:
        for value in ("Bearer claude-secret-token-for-tests", "Bearer ", "Bearer", "", "bearer " + os.environ["API_TOKEN"]):
            assert c.request(method, path, headers={"Authorization": value}).status_code == 401
        assert c.request(method, path + ("&" if "?" in path else "?") + "token=" + os.environ["API_TOKEN"]).status_code == 401


# ---- Hostile input -------------------------------------------------------------------------------------------------

BAD_VALUES = [
    None, True, 0, -1, 1.5, 10**30, float("1e300"), "", " ", "\x00", "\ud800", "a\udfff", [], {}, [[]], {"a": 1},
    "0000-01-01", "10000-01-01", "2026-13-01", "2026-02-30", "２０２６-01-01", "2026-01-01T00:00:00", "2026-01-01\n",
    "USD\n", "usd", "ÅÅÅ", "x" * 5000, "../../etc/passwd", "nan", "Infinity",
]  # fmt: skip


def test_no_bad_value_in_any_invoice_field_is_a_500(client):
    id = create(client)["id"]
    before = get(client, id)
    for field in new():
        for value in BAD_VALUES:
            if field == "number" and value in ("0000-01-01", "10000-01-01", "2026-13-01", "2026-02-30", "２０２６-01-01",
                                               "2026-01-01T00:00:00", "2026-01-01\n", "USD\n", "usd", "ÅÅÅ",
                                               "../../etc/passwd", "nan", "Infinity"):  # fmt: skip
                continue  # odd, but a number is free text
            is_4xx(send(client, "POST", URL, {**new(number="other"), field: value}))
            is_4xx(send(client, "PATCH", f"{URL}/{id}", {field: value}))
    assert get(client, id) == before
    assert len(client.get(f"{URL}?book=business").json()) == 1


def test_no_bad_value_in_the_small_bodies_is_a_500(client):
    id = create(client)["id"]
    for value in BAD_VALUES:
        is_4xx(send(client, "POST", f"{URL}/{id}/paid", {"paid_on": value}))
        is_4xx(send(client, "POST", f"{URL}/{id}/entry", {"category_id": value}))
    for body in (b"", b"[]", b"null", b"{", b"\xff\xfe", b"9" * 5000, b'{"paid_on": ' + b"9" * 5000 + b"}"):
        is_4xx(send(client, "POST", f"{URL}/{id}/paid", body))
    assert get(client, id)["paid_on"] is None


def test_bytes_that_are_not_text_and_not_json_are_a_4xx(client):
    """The 422 echoes the body it got; bytes that aren't UTF-8 can't be echoed."""
    is_4xx(client.post(URL, content=b"\xff\xfe"))
    is_4xx(client.post(URL, content=b"%PDF-\xe2\xe3", headers={"Content-Type": "application/pdf"}))


def test_no_bad_query_is_a_500(client):
    for value in ("0", "10000", "-1", "1e3", "2026.5", "", "9" * 5000, "%00", "%ED%A0%80", "２０２６x"):
        is_4xx(client.get(f"/api/money/csv?file=summary&book=business&year={value}"))
        is_4xx(client.get(f"/api/money/totals/invoices?book=business&from={value or 'x'}"))
        is_4xx(client.get(f"{URL}?book={value}"))
        is_4xx(client.get(f"{URL}/{value or 'x'}/pdf"))


def test_a_deeply_nested_body_is_a_4xx(client):
    id = create(client)["id"]
    """Too deep for the 422, which echoes the body it got."""
    for depth in (50, 200, 400, 900, 5000, 100_000):
        body = b'{"number": ' + b"[" * depth + b"]" * depth + b"}"
        is_4xx(send(client, "PATCH", f"{URL}/{id}", body))


@pytest.mark.parametrize("currency", ["EUR", "USD"])
@pytest.mark.parametrize("day", ["0001-01-01", "9999-12-31"])
def test_the_ends_of_the_calendar_work_everywhere(client, folder, day, currency):
    id = create(client, occurred_on=day, due_on=day, currency=currency, amount_cents=10**12)["id"]
    ok(pay(client, id, day))
    ok(add_entry(client, id))
    with psycopg.connect(TEST_URL, row_factory=psycopg.rows.dict_row) as conn:
        rates.fill(conn)
    year = int(day[:4])
    for file in ("summary", "entries", "invoices"):
        text = client.get(f"/api/money/csv?file={file}&book=business&year={year}")
        assert text.status_code == 200, text.text
    assert "10000000000,00" in client.get(f"/api/money/csv?file=invoices&book=business&year={year}").text
    assert ok(client.get(f"/api/money/totals/invoices?book=business&from={day}&to={day}"))["paid_count"] == 1
    archive(client, id)
    ok(client.get("/api/archive"))
    restore(client, id)


# ---- Subscriptions -------------------------------------------------------------------------------------------------


def sub(**fields):
    return {
        "id": str(uuid.uuid4()), "book": "business", "name": "Adobe CC", "amount_cents": 1250, "currency": "EUR",
        "period_months": 1, "renews_on": "2027-01-31", "created_at": later(), "updated_at": later(),
        "_deleted": False, **fields,
    }  # fmt: skip


def push(client, *docs):
    return send(client, "POST", f"{SUBS}/push", list(docs))


def test_no_bad_value_in_a_subscription_is_a_500(client):
    for field in ("book", "name", "amount_cents", "currency", "period_months", "renews_on", "id", "created_at", "_deleted"):
        for value in BAD_VALUES:
            response = push(client, sub(**{field: value}))
            assert response.status_code in (200, 422), (field, value, response.text[:300])
            if response.status_code == 200:  # taken: then it can be pulled again, and the Archive page can show it
                ok(client.get(f"{SUBS}/pull?seq=0&limit=1000"))
                ok(client.get("/api/archive"))
    is_4xx(client.get(f"{SUBS}/pull?limit=0"))
    ok(client.get(f"{SUBS}/pull?seq={10**30}"))


def test_odd_timestamps_never_block_a_device(client):
    for stamp in ("0001-01-01T00:00:00Z", "9999-12-31T23:59:59Z", "9999-12-31T23:59:59-23:59", "2026-12-25T10:00:00"):
        doc = sub(created_at=stamp, updated_at=stamp)
        ok(push(client, doc))
        [row] = [d for d in ok(client.get(f"{SUBS}/pull?seq=0&limit=1000"))["documents"] if d["id"] == doc["id"]]
        assert row["name"] == "Adobe CC"


def test_an_archived_subscription_cannot_be_changed_or_revived_by_a_push(client):
    doc = sub()
    ok(push(client, doc))
    gone = {**doc, "_deleted": True, "updated_at": later()}
    ok(push(client, gone))
    [back] = ok(push(client, {**doc, "name": "revived", "updated_at": later()}))
    assert back["_deleted"] is True and back["name"] == "Adobe CC"
    [back] = ok(push(client, {**gone, "name": "changed", "updated_at": later()}))
    assert back["name"] == "Adobe CC"


# ---- PDF -----------------------------------------------------------------------------------------------------------


def raw(port, request: bytes, *parts, wait=0.0, close=False):
    """Bytes as they are, which httpx would refuse to send; the answer's status line."""
    with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
        s.sendall(request)
        for part in parts:
            time.sleep(wait)
            try:
                s.sendall(part)
            except OSError:
                break
        if close:
            return b""
        try:
            return s.recv(65536).split(b"\r\n")[0]
        except ConnectionResetError:
            return b"reset"


@pytest.fixture
def http(live):
    headers = {"Authorization": f"Bearer {os.environ['API_TOKEN']}"}
    with httpx.Client(base_url=f"http://127.0.0.1:{live}", headers=headers, timeout=20) as c:
        yield c


def head(id, *lines):
    token = os.environ["API_TOKEN"]
    return "\r\n".join([f"PUT {URL}/{id}/pdf HTTP/1.1", "Host: x", f"Authorization: Bearer {token}", *lines, "", ""]).encode()


def test_lying_lengths_and_broken_chunks_leave_nothing(live, http, folder, caplog):
    invoice = ok(http.put(f"{URL}/{create(http)['id']}/pdf", content=FILE))
    id = invoice["id"]
    kept = [f"{invoice['pdf_id']}.pdf"]
    for lines, body in [
        (["Content-Length: -5"], b"%PDF-1.7"),
        (["Content-Length: " + "9" * 5000], b"%PDF-1.7"),
        (["Content-Length: 99999999999999999999"], b"%PDF-1.7"),
        (["Content-Length: 1", "Content-Length: 8"], b"%PDF-1.7"),
        (["Content-Length: 5x"], b"%PDF-1.7"),
        (["Transfer-Encoding: chunked"], b"zz\r\n%PDF-1.7\r\n"),
        (["Transfer-Encoding: chunked"], b"FFFFFFFFFFFFFFFFFFFFFFFF\r\n%PDF-1.7\r\n"),
    ]:
        status = raw(live, head(id, *lines) + body)
        assert b" 4" in status or status in (b"", b"reset"), (lines, status)
    # cut: a longer length than sent, and a chunked body without its end
    raw(live, head(id, f"Content-Length: {len(FILE) + 100}") + FILE, close=True)
    raw(live, head(id, "Transfer-Encoding: chunked") + b"8\r\n%PDF-1.7\r\n", close=True)
    # Clean for half a second: right after the cut, the server may not have started on those two uploads yet
    clean_since = time.monotonic()
    deadline = clean_since + 10
    while time.monotonic() < clean_since + 0.5:
        assert time.monotonic() < deadline, files(folder)
        time.sleep(0.02)
        if files(folder) != kept:
            clean_since = time.monotonic()
    assert get(http, id) == invoice
    assert "Traceback" not in caplog.text


def test_more_bytes_than_the_content_length_are_not_stored(live, http, folder):
    id = create(http)["id"]
    raw(live, head(id, "Content-Length: 8") + b"%PDF-1.7<script>")
    assert http.get(f"{URL}/{id}/pdf").content == b"%PDF-1.7"


def test_two_uploads_at_once_leave_one_whole_file(http, folder):
    id = create(http)["id"]
    bodies = [b"%PDF-" + bytes([n]) * 3_000_000 for n in range(4)]
    answers = at_once(*[lambda b=b: http.put(f"{URL}/{id}/pdf", content=b) for b in bodies])
    assert [a.status_code for a in answers] == [200] * 4
    assert http.get(f"{URL}/{id}/pdf").content in bodies
    assert not [n for n in files(folder) if n.endswith(".part")]
    for a, body in zip(answers, bodies):  # each answer names the file that request sent
        assert (folder / f"{a.json()['pdf_id']}.pdf").read_bytes() == body


def test_uploads_racing_an_archive_leave_no_stray_file(http, folder):
    for n in range(8):
        id = create(http, number=f"R {n}")["id"]
        put, done = at_once(
            lambda: http.put(f"{URL}/{id}/pdf", content=FILE), lambda: http.post(f"{URL}/{id}/archive")
        )
        assert done.status_code == 200 and put.status_code in (200, 404)
        pdf_id = sql("SELECT pdf_id FROM money_invoices WHERE id = %s", (id,))[0]["pdf_id"]
        assert (pdf_id is not None) == (put.status_code == 200)
    known = {f"{r['pdf_id']}.pdf" for r in sql("SELECT pdf_id FROM money_invoices WHERE pdf_id IS NOT NULL")}
    assert set(files(folder)) == known


def test_the_path_never_leaves_the_folder(live, http, folder):
    folder.mkdir()
    (folder.parent / "secret.pdf").write_bytes(b"%PDF-secret")
    for id in ("..%2F..%2Fsecret", "../secret", "%2e%2e/secret", "..", f"{UNKNOWN}%2F..%2F..%2Fsecret", f"{UNKNOWN}%00"):
        token = os.environ["API_TOKEN"]
        status = raw(live, f"GET {URL}/{id}/pdf HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {token}\r\n\r\n".encode())
        assert b" 4" in status, (id, status)


def test_a_pdf_is_served_as_a_pdf_whatever_was_sent(client, folder):
    """PDF magic, then HTML, sent as text/html: the type comes from the route, not from the upload."""
    id = create(client)["id"]
    ok(client.put(f"{URL}/{id}/pdf", content=b"%PDF-1.7<html><script>1</script>", headers={"Content-Type": "text/html"}))
    response = client.get(f"{URL}/{id}/pdf")
    assert response.headers["content-type"] == "application/pdf"


def test_odd_ranges_are_not_a_500(client, folder):
    id = create(client)["id"]
    ok(client.put(f"{URL}/{id}/pdf", content=FILE))
    for value in ("bytes=0-4", "bytes=99999999-", "bytes=-0", "bytes=5-1", "x", "bytes=" + "0-1," * 2000 + "0-1", "bytes=" + "9" * 5000 + "-"):
        response = client.get(f"{URL}/{id}/pdf", headers={"Range": value})
        assert response.status_code in (200, 206, 400, 416), (value[:30], response.status_code)
        assert len(response.content) < 3 * len(FILE) + 500_000


# ---- CSV -----------------------------------------------------------------------------------------------------------


def cells(client, file, year=2026, book="business"):
    response = client.get(f"/api/money/csv?file={file}&book={book}&year={year}")
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8-sig")
    return list(csv.reader(io.StringIO(text, newline=""), delimiter=";"))


FORMULAS = ["=1+1", "+1", "-1", "@SUM(1)", "\t=1", "\r=1", "=1;2", '="a"&"b"', "=1\r\n=2", "=cmd|' /C calc'!A0"]


@pytest.mark.parametrize("text", FORMULAS)
def test_no_text_cell_is_a_formula(client, text):
    """Every text column of the three files: numbers, client, project and category names, notes."""
    category, project = str(uuid.uuid4()), str(uuid.uuid4())
    sql("UPDATE clients SET name = %s WHERE id = %s", (text, ACME))
    sql("INSERT INTO projects (id, name, folder) VALUES (%s, %s, %s)", (project, text, f"p{project[:8]}"))
    sql(
        "INSERT INTO money_categories (id, book, name, created_at, updated_at, seq)"
        " VALUES (%s, 'business', %s, now(), now(), nextval('money_categories_seq'))", (category, text),
    )
    try:
        create(client, number=text.strip() or "x", occurred_on="2026-12-01")
        for note, hidden in ((text, False), ("plain", True)):
            entry = {
                "id": str(uuid.uuid4()), "book": "business", "kind": "expense", "occurred_on": "2026-12-01",
                "amount_cents": 5, "currency": "EUR", "category_id": category, "client_id": ACME, "project_id": project,
                "note": note, "created_at": later(), "updated_at": later(),
            }  # fmt: skip
            ok(client.post("/api/money/money_entries/push", json=[entry]))
            sql("UPDATE money_categories SET hidden = %s WHERE id = %s", (hidden, category))
        amounts = {"invoices": {5, 7, 9}, "entries": {3, 5, 7}, "summary": {2, 3, 4, 5, 6}}
        seen = 0
        for file, numbers in amounts.items():
            rows = cells(client, file)
            assert len({len(r) for r in rows}) == 1, "a cell broke its row"
            for row in rows[1:]:
                for n, cell in enumerate(row):
                    if n not in numbers:
                        assert not cell.startswith(("=", "+", "-", "@", "\t", "\r")), (file, row)
                        seen += text in cell
        assert seen >= 6
    finally:
        sql("DELETE FROM projects WHERE id = %s", (project,))
        sql("DELETE FROM money_categories WHERE id = %s", (category,))


def test_the_largest_amounts_are_exact(client):
    top = 10**12
    for n in range(30):
        ok(pay(client, create(client, number=f"N {n}", amount_cents=top - n)["id"]))
    exact = 30 * top - sum(range(30))
    assert ok(client.get("/api/money/totals/invoices?book=business"))["paid_cents"] == exact
    [paid] = [r for r in cells(client, "summary") if r[:2] == ["Invoices", "Paid"]]
    assert paid[5] == f"{exact // 100},{exact % 100:02d}"


# ---- Races on one invoice ------------------------------------------------------------------------------------------


def test_everything_at_once_on_one_invoice_keeps_its_rules(client):
    """Random changes from six threads; afterwards the invoice must be a state the routes allow, with one entry at most."""
    for seed in range(6):
        rng = random.Random(seed)
        id = create(client, number=f"S {seed}", currency="USD")["id"]
        calls = [
            lambda: pay(client, id), lambda: client.post(f"{URL}/{id}/unpaid"), lambda: add_entry(client, id),
            lambda: client.post(f"{URL}/{id}/archive"), lambda: client.post(f"/api/archive/money/{id}/restore"),
            lambda: client.patch(f"{URL}/{id}", json={"amount_cents": rng.randint(1, 999), "currency": rng.choice(["EUR", "USD"])}),
        ]  # fmt: skip
        answers = []
        for _ in range(8):
            answers += at_once(*[rng.choice(calls) for _ in range(6)])
        assert {a.status_code for a in answers} <= {200, 404, 409}, [a.text for a in answers if a.status_code > 409]
        [row] = sql("SELECT * FROM money_invoices WHERE id = %s", (id,))
        entries = sql("SELECT * FROM money_entries WHERE note = %s", (f"Invoice S {seed}",))
        assert len(entries) == (1 if row["entry_id"] else 0)
        if entries:
            assert row["paid_on"] is not None  # its entry was never archived, so it can't be unpaid
        assert row["eur_cents"] == (row["amount_cents"] if row["currency"] == "EUR" else None)


def test_the_filler_racing_an_edit_never_leaves_an_old_euro_value(client):
    sql("INSERT INTO money_rates VALUES ('2026-12-01', 'USD', 2)")
    for n in range(8):
        id = create(client, number=f"F {n}", currency="USD", occurred_on="2026-11-01")["id"]  # no rate: it waits
        assert get(client, id)["eur_cents"] is None
        sql("INSERT INTO money_rates VALUES ('2026-11-01', 'USD', 4) ON CONFLICT DO NOTHING")

        def fill():
            with psycopg.connect(TEST_URL) as conn:
                return rates.fill(conn)

        change = {"amount_cents": 1000, "occurred_on": "2026-12-01"}
        _, answer = at_once(fill, lambda: client.patch(f"{URL}/{id}", json=change))
        ok(answer)
        assert get(client, id)["eur_cents"] == 500
        sql("DELETE FROM money_rates WHERE day = '2026-11-01'")


def test_two_invoices_swapping_numbers_at_once_is_never_a_5xx(client):
    """Each change holds its own row and waits for the other's number. Postgres ends one as a deadlock, an
    OperationalError, which the app answers as 503 "database unavailable" after a second."""
    a, b = create(client, number="A")["id"], create(client, number="B")["id"]
    for _ in range(60):
        answers = at_once(
            lambda: client.patch(f"{URL}/{a}", json={"number": "B"}),
            lambda: client.patch(f"{URL}/{b}", json={"number": "A"}),
        )
        assert [r.text for r in answers if r.status_code >= 500] == []


# ---- Totals --------------------------------------------------------------------------------------------------------


def test_random_years_agree_in_every_place(client):
    """Invoices around two year ends, some paid, archived or waiting: the route, the files and plain sums agree."""
    rng = random.Random(7)
    days = ["2025-12-31", "2026-01-01", "2026-06-15", "2026-12-31", "2027-01-01"]
    made = []
    for n in range(40):
        day, book = rng.choice(days), rng.choice(["business", "personal"])
        invoice = create(client, number=f"T {n}", book=book, occurred_on=day, due_on="2027-06-01",
                         amount_cents=rng.randint(1, 10**6), currency=rng.choice(["EUR", "EUR", "USD"]))  # fmt: skip
        paid, gone = rng.random() < 0.5, rng.random() < 0.2
        entry = None
        if paid:
            pay_day = rng.choice(days)
            ok(pay(client, invoice["id"], pay_day))
            if rng.random() < 0.6:
                entry = ok(add_entry(client, invoice["id"], CLIENT_WORK if book == "business" else SALARY))["entry_id"]
                if rng.random() < 0.3:
                    archive_entry(client, entry)
                    entry = None
        if gone:
            archive(client, invoice["id"])
        made.append((invoice, paid, gone, entry and (pay_day, invoice["eur_cents"], book)))
    for year in (2025, 2026, 2027):
        for book in ("business", "personal"):
            range_ = f"book={book}&from={year}-01-01&to={year}-12-31"
            mine = [(i, p) for i, p, gone, _ in made if not gone and i["book"] == book and i["occurred_on"][:4] == str(year)]
            totals = ok(client.get(f"/api/money/totals/invoices?{range_}"))
            assert totals["paid_count"] == sum(p for _, p in mine)
            assert totals["unpaid_count"] == sum(not p for _, p in mine)
            assert totals["paid_cents"] == sum(i["eur_cents"] or 0 for i, p in mine if p)
            assert totals["unpaid_cents"] == sum(i["eur_cents"] or 0 for i, p in mine if not p)
            assert totals["waiting"] == sum(i["eur_cents"] is None for i, _ in mine)
            assert len(cells(client, "invoices", year, book)) == 1 + len(mine)
            entries = [e for *_, e in made if e and e[2] == book and e[0][:4] == str(year)]
            [sums] = ok(client.get(f"/api/money/totals?{range_}"))["books"]
            assert sums["income_cents"] == sum(e[1] or 0 for e in entries)  # once each, archived invoices' entries too
            assert len(cells(client, "entries", year, book)) == 1 + len(entries)
