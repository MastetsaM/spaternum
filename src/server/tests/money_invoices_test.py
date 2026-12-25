"""Invoices (planning/specs/money/11-server2_spec.md): create, change, paid, the income entry, archive and restore,
the PDF, races between two requests, bad input and the failure paths. Field validation is in money2_contract_test.py."""

import dataclasses
import errno
import logging
import os
import socket
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

import httpx
import psycopg
import pytest
import uvicorn
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from conftest import TEST_URL, later
from spaternum import db as database
from spaternum.money import pdf

URL = "/api/money/invoices"
ACME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
UNKNOWN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
CLIENT_WORK = "00000000-0000-4000-8000-000000000001"  # business
SALARY = "00000000-0000-4000-8000-000000000007"  # personal
FILE = b"%PDF-1.7\n" + bytes(range(256)) * 400


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else cur.rowcount


def clean():
    sql("TRUNCATE money_invoices, money_entries, money_rates, clients")
    sql("UPDATE money_categories SET hidden = false")


@pytest.fixture(autouse=True)
def empty():
    clean()
    sql("INSERT INTO clients (id, name) VALUES (%s, 'Acme'), (%s, 'Other')", (ACME, OTHER))
    yield
    clean()


@pytest.fixture
def folder(app, tmp_path):
    app.state.settings = dataclasses.replace(app.state.settings, data_dir=tmp_path)
    return tmp_path / "invoices"


def new(**fields):
    return {
        "book": "business", "number": "FT 2026/12", "client_id": ACME, "amount_cents": 120000, "currency": "EUR",
        "occurred_on": "2026-12-01", "due_on": "2026-12-31", **fields,
    }  # fmt: skip


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def refused(response, status, detail=None):
    assert response.status_code == status, response.text
    if detail is not None:
        assert response.json() == {"detail": detail}


def create(client, **fields):
    return ok(client.post(URL, json=new(**fields)), 201)


def pay(client, id, day="2026-12-20"):
    return client.post(f"{URL}/{id}/paid", json={"paid_on": day})


def add_entry(client, id, category=CLIENT_WORK):
    return client.post(f"{URL}/{id}/entry", json={"category_id": category})


def archive(client, id):
    assert ok(client.post(f"{URL}/{id}/archive")) == {"status": "archived"}


def restore(client, id):
    assert ok(client.post(f"/api/archive/money/{id}/restore")) == {"status": "restored"}


def get(client, id):
    return ok(client.get(f"{URL}/{id}"))


def pulled_entry(client, id):
    docs = client.get("/api/money/money_entries/pull?seq=0&limit=1000").json()["documents"]
    return next(d for d in docs if d["id"] == id)


def archive_entry(client, id):
    doc = {**pulled_entry(client, id), "_deleted": True, "updated_at": later()}
    assert ok(client.post("/api/money/money_entries/push", json=[doc])) == []


def at_once(*calls):
    """Runs the calls in threads that start together; their answers in order."""
    gate = threading.Barrier(len(calls))

    def run(call):
        gate.wait()
        return call()

    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(run, c) for c in calls]]


# ---- Create, read, list, change -----------------------------------------------------------------------------------


def test_create_and_read(client):
    invoice = create(client, number="  FT 2026/12 ")
    assert {k: invoice[k] for k in new()} == new()
    assert [invoice[k] for k in ("paid_on", "pdf_id", "entry_id", "entry_archived")] == [None, None, None, False]
    assert invoice["eur_cents"] == 120000
    assert get(client, invoice["id"]) == invoice


def test_list_is_per_book_newest_first_then_by_number(client):
    for number, day in [("B", "2026-12-01"), ("a", "2026-12-01"), ("C", "2026-12-15")]:
        create(client, number=number, occurred_on=day)
    create(client, number="P", book="personal")
    archive(client, create(client, number="gone")["id"])
    assert [i["number"] for i in ok(client.get(f"{URL}?book=business"))] == ["C", "a", "B"]
    assert [i["number"] for i in ok(client.get(f"{URL}?book=personal"))] == ["P"]


def test_change_only_what_is_sent(client):
    before = create(client)
    after = ok(client.patch(f"{URL}/{before['id']}", json={"number": "FT 2026/13", "amount_cents": 5}))
    assert after["updated_at"] > before["updated_at"]
    assert after == {
        **before, "number": "FT 2026/13", "amount_cents": 5, "eur_cents": 5, "updated_at": after["updated_at"],
    }  # fmt: skip
    assert ok(client.patch(f"{URL}/{before['id']}", json={})) == after


def test_dates_are_checked_on_the_result_of_a_change(client):
    url = f"{URL}/{create(client)['id']}"  # 1 to 31 December
    message = "due before the invoice's date"
    refused(client.patch(url, json={"due_on": "2026-11-30"}), 422, message)
    refused(client.patch(url, json={"occurred_on": "2027-01-01"}), 422, message)
    ok(client.patch(url, json={"occurred_on": "2027-01-01", "due_on": "2027-01-01"}))
    ok(client.patch(url, json={"due_on": "2027-01-02"}))


def test_an_unknown_or_archived_invoice_is_404_everywhere(client, folder):
    archived = create(client)["id"]
    archive(client, archived)
    for id in (UNKNOWN, archived):
        for method, path, options in [
            ("GET", "", {}),
            ("PATCH", "", {"json": {"number": "X"}}),
            ("PATCH", "", {"json": {}}),
            ("POST", "/paid", {"json": {"paid_on": "2026-12-20"}}),
            ("POST", "/unpaid", {}),
            ("POST", "/entry", {"json": {"category_id": CLIENT_WORK}}),
            ("POST", "/archive", {}),
            ("PUT", "/pdf", {"content": FILE}),
            ("GET", "/pdf", {}),
        ]:
            refused(client.request(method, f"{URL}/{id}{path}", **options), 404, "no such invoice")
    assert not folder.exists()


# ---- The client ----------------------------------------------------------------------------------------------------


def test_the_client_must_exist_when_chosen(client):
    sql("UPDATE clients SET archived_at = now() WHERE id = %s", (OTHER,))
    id = create(client)["id"]
    for bad in (UNKNOWN, OTHER):
        refused(client.post(URL, json=new(number="X", client_id=bad)), 422, "no such client")
        refused(client.patch(f"{URL}/{id}", json={"client_id": bad}), 422, "no such client")


def test_a_client_archived_later_blocks_nothing(client):
    id = create(client)["id"]
    sql("UPDATE clients SET archived_at = now()")
    assert [i["id"] for i in ok(client.get(f"{URL}?book=business"))] == [id]
    ok(client.patch(f"{URL}/{id}", json={"amount_cents": 7}))
    ok(client.patch(f"{URL}/{id}", json={"client_id": ACME, "amount_cents": 8}))  # sent unchanged
    ok(pay(client, id))
    ok(add_entry(client, id))
    archive(client, id)


# ---- The number ----------------------------------------------------------------------------------------------------


def test_a_number_is_used_once(client):
    first = create(client)["id"]
    second = create(client, number="FT 2026/13")["id"]
    exists = "Invoice FT 2026/12 already exists"
    refused(client.post(URL, json=new()), 409, exists)
    refused(client.post(URL, json=new(number="ft 2026/12", book="personal")), 409, exists)
    refused(client.patch(f"{URL}/{second}", json={"number": "Ft 2026/12"}), 409, exists)
    ok(client.patch(f"{URL}/{first}", json={"number": "ft 2026/12"}))  # its own, in another case
    ok(client.patch(f"{URL}/{first}", json={"number": "FT 2026/12"}))
    archive(client, first)
    in_archive = "Invoice FT 2026/12 is in the archive. Restore it from the Archive page."
    refused(client.post(URL, json=new(number="ft 2026/12")), 409, in_archive)
    refused(client.patch(f"{URL}/{second}", json={"number": "FT 2026/12"}), 409, in_archive)
    assert get(client, second)["number"] == "FT 2026/13"


def test_two_creates_at_once(client):
    for n in range(5):
        answers = at_once(*[lambda: client.post(URL, json=new(number=f"R {n}"))] * 2)
        assert sorted(a.status_code for a in answers) == [201, 409]
        refused(max(answers, key=lambda a: a.status_code), 409, f"Invoice R {n} already exists")
    assert sql("SELECT count(*) AS n FROM money_invoices")[0]["n"] == 5


def test_a_create_waits_for_the_other_ones_commit(client):
    """The first request's transaction is still open when the second one comes: the index makes it wait."""
    with psycopg.connect(TEST_URL) as first, ThreadPoolExecutor(1) as pool:
        first.execute(
            "INSERT INTO money_invoices (id, book, number, client_id, amount_cents, currency, occurred_on, due_on)"
            " VALUES (gen_random_uuid(), 'business', 'ft 2026/12', %s, 1, 'EUR', '2026-12-01', '2026-12-01')",
            (ACME,),
        )
        second = pool.submit(client.post, URL, json=new())
        wait_for_a_lock()
        assert not second.done()
        first.commit()
        refused(second.result(timeout=5), 409, "Invoice ft 2026/12 already exists")


def wait_for_a_lock():
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if sql("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"):
            return
        time.sleep(0.02)
    raise AssertionError("nothing waits for a lock")


# ---- Paid and unpaid -----------------------------------------------------------------------------------------------


def test_paid_twice_keeps_the_first_date(client):
    id = create(client)["id"]
    refused(client.post(f"{URL}/{id}/unpaid"), 409, "It isn't paid")
    assert ok(pay(client, id))["paid_on"] == "2026-12-20"
    refused(pay(client, id, "2026-12-24"), 409, "Already paid on 2026-12-20")
    assert get(client, id)["paid_on"] == "2026-12-20"
    assert ok(client.post(f"{URL}/{id}/unpaid"))["paid_on"] is None
    assert ok(pay(client, id, "2026-12-24"))["paid_on"] == "2026-12-24"


def test_two_devices_pay_at_once(client):
    id = create(client)["id"]
    answers = at_once(lambda: pay(client, id, "2026-12-20"), lambda: pay(client, id, "2026-12-21"))
    assert sorted(a.status_code for a in answers) == [200, 409]
    won = next(a for a in answers if a.status_code == 200).json()["paid_on"]
    assert get(client, id)["paid_on"] == won


# ---- The income entry ----------------------------------------------------------------------------------------------


def test_the_entry_of_a_paid_invoice(client):
    id = create(client)["id"]
    refused(add_entry(client, id), 409, "It isn't paid")
    ok(pay(client, id))
    invoice = ok(add_entry(client, id))
    assert invoice["entry_id"] and invoice["entry_archived"] is False
    entry = pulled_entry(client, invoice["entry_id"])
    expected = {
        "book": "business", "kind": "income", "to_book": None, "occurred_on": "2026-12-20", "amount_cents": 120000,
        "currency": "EUR", "category_id": CLIENT_WORK, "note": "Invoice FT 2026/12", "client_id": ACME,
        "project_id": None, "eur_cents": 120000, "_deleted": False,
    }  # fmt: skip
    assert {k: entry[k] for k in expected} == expected
    assert entry["created_at"] == entry["updated_at"]
    # in that month's totals and the client's, once: the invoice itself adds nothing
    [book] = ok(client.get("/api/money/totals?book=business&from=2026-12-01&to=2026-12-31"))["books"]
    assert book["income_cents"] == 120000
    assert ok(client.get(f"/api/money/totals/clients/{ACME}"))["books"][0]["income_cents"] == 120000
    refused(add_entry(client, id), 409, "It already has an income entry")


def test_the_entry_uses_the_rate_of_the_day_it_was_paid(client):
    sql("INSERT INTO money_rates VALUES ('2026-12-01', 'USD', 1.25), ('2026-12-18', 'USD', 1.2)")
    invoice = create(client, currency="USD")
    assert invoice["eur_cents"] == 96000
    ok(pay(client, invoice["id"], "2026-12-18"))
    entry = pulled_entry(client, ok(add_entry(client, invoice["id"]))["entry_id"])
    assert (entry["eur_rate"], entry["rate_on"], entry["eur_cents"]) == ("1.2", "2026-12-18", 100000)


def test_the_entrys_category_must_be_an_active_one_of_the_book(client):
    id = create(client)["id"]
    ok(pay(client, id))
    refused(add_entry(client, id, UNKNOWN), 422, "no such category in this book")
    refused(add_entry(client, id, SALARY), 422, "no such category in this book")
    sql("UPDATE money_categories SET hidden = true WHERE id = %s", (CLIENT_WORK,))
    refused(add_entry(client, id), 422, "no such category in this book")
    assert get(client, id)["entry_id"] is None
    assert sql("SELECT count(*) AS n FROM money_entries")[0]["n"] == 0


def test_two_entries_at_once_make_one(client):
    for n in range(5):
        id = create(client, number=f"R {n}")["id"]
        ok(pay(client, id))
        answers = at_once(*[lambda: add_entry(client, id)] * 3)
        assert sorted(a.status_code for a in answers) == [200, 409, 409]
        for answer in answers:
            if answer.status_code == 409:
                refused(answer, 409, "It already has an income entry")
        assert sql("SELECT count(*) AS n FROM money_entries")[0]["n"] == n + 1


def test_unpaid_needs_the_entry_archived(client):
    id = create(client)["id"]
    ok(pay(client, id))
    entry = ok(add_entry(client, id))["entry_id"]
    refused(client.post(f"{URL}/{id}/unpaid"), 409, "Archive its income entry first")
    archive_entry(client, entry)
    assert get(client, id)["entry_archived"] is True
    refused(add_entry(client, id), 409, "Its income entry is archived. Restore it from the Archive page.")
    unpaid = ok(client.post(f"{URL}/{id}/unpaid"))
    assert (unpaid["paid_on"], unpaid["entry_id"], unpaid["entry_archived"]) == (None, entry, True)
    ok(pay(client, id))  # paid again: still its one entry
    refused(add_entry(client, id), 409, "Its income entry is archived. Restore it from the Archive page.")
    restore(client, entry)
    assert get(client, id)["entry_archived"] is False


def test_an_invoice_and_its_entry_change_apart(client):
    id = create(client)["id"]
    ok(pay(client, id))
    entry_id = ok(add_entry(client, id))["entry_id"]
    entry = pulled_entry(client, entry_id)
    ok(client.patch(f"{URL}/{id}", json={"amount_cents": 1, "number": "X", "book": "personal", "client_id": OTHER}))
    archive(client, id)
    assert pulled_entry(client, entry_id) == entry
    restore(client, id)
    before = get(client, id)
    ok(client.post("/api/money/money_entries/push", json=[{**entry, "amount_cents": 9, "updated_at": later()}]))
    assert get(client, id) == before


# ---- Archive page --------------------------------------------------------------------------------------------------


def test_restoring_brings_back_the_pdf_the_paid_date_and_the_entry(client, folder):
    id = create(client)["id"]
    ok(client.put(f"{URL}/{id}/pdf", content=FILE))
    ok(pay(client, id))
    before = ok(add_entry(client, id))
    archive(client, id)
    [item] = ok(client.get("/api/archive?type=invoice"))
    assert (item["module"], item["id"], item["items"]) == ("money", id, 0)
    assert item["title"] == "FT 2026/12 · Acme · 1200.00 EUR"
    restore(client, id)
    after = get(client, id)
    assert after == {**before, "updated_at": after["updated_at"]}
    assert client.get(f"{URL}/{id}/pdf").content == FILE
    assert ok(client.get("/api/archive?type=invoice")) == []
    refused(client.post(f"/api/archive/money/{id}/restore"), 404)


def test_the_archive_names_an_archived_client(client):
    archive(client, create(client)["id"])
    sql("UPDATE clients SET archived_at = now()")
    assert ok(client.get("/api/archive?type=invoice"))[0]["title"] == "FT 2026/12 · Acme · 1200.00 EUR"


# ---- PDF -----------------------------------------------------------------------------------------------------------


def files(folder):
    return sorted(p.name for p in folder.iterdir()) if folder.exists() else []


def with_pdf(client):
    return ok(client.put(f"{URL}/{create(client)['id']}/pdf", content=FILE))


def still_has(client, folder, invoice):
    """The invoice and its PDF are as they were, and nothing else is in the folder."""
    assert get(client, invoice["id"]) == invoice
    assert client.get(f"{URL}/{invoice['id']}/pdf").content == FILE
    assert files(folder) == [f"{invoice['pdf_id']}.pdf"]


def test_pdf_round_trip_and_replace(client, folder):
    id = create(client)["id"]
    refused(client.get(f"{URL}/{id}/pdf"), 404, "no PDF")
    first = ok(client.put(f"{URL}/{id}/pdf", content=FILE, headers={"Content-Type": "application/pdf"}))
    response = client.get(f"{URL}/{id}/pdf")
    assert response.content == FILE and response.headers["content-type"] == "application/pdf"
    second = ok(client.put(f"{URL}/{id}/pdf", content=FILE + b"2"))
    assert second["pdf_id"] != first["pdf_id"]
    assert client.get(f"{URL}/{id}/pdf").content == FILE + b"2"
    assert files(folder) == sorted(f"{i['pdf_id']}.pdf" for i in (first, second))


def test_pdf_missing_on_disk(client, folder, caplog):
    invoice = with_pdf(client)
    pdf.path(folder.parent, invoice["pdf_id"]).rename(folder.parent / "elsewhere")
    with caplog.at_level(logging.ERROR):
        refused(client.get(f"{URL}/{invoice['id']}/pdf"), 404, "The PDF is missing on the server")
    assert "missing on disk" in caplog.text


def chunks(*parts):
    """Sent chunked, without a Content-Length."""
    yield from parts


@pytest.mark.parametrize(
    "body",
    [b"", b"%PDF", b"<!DOCTYPE html><html></html>", b" %PDF-1.7", b"%pdf-1.7"],
    ids=["empty", "too short", "HTML", "space first", "lower case"],
)
def test_not_a_pdf_is_422(client, folder, body):
    invoice = with_pdf(client)
    refused(client.put(f"{URL}/{invoice['id']}/pdf", content=body), 422, "This file isn't a PDF")
    still_has(client, folder, invoice)


def test_the_first_bytes_can_come_in_pieces(client, folder):
    id = create(client)["id"]
    ok(client.put(f"{URL}/{id}/pdf", content=chunks(b"%P", b"", b"DF", b"-1.7 rest")))
    assert client.get(f"{URL}/{id}/pdf").content == b"%PDF-1.7 rest"


def test_pdf_size_limit(client, folder):
    limit = 20 * 1024 * 1024
    invoice = with_pdf(client)
    url = f"{URL}/{invoice['id']}/pdf"
    big = b"%PDF-" + bytes(limit - 4)  # one byte over
    refused(client.put(url, content=big), 413, "The PDF is over 20 MB")
    refused(client.put(url, content=chunks(big[:limit], big[limit:])), 413, "The PDF is over 20 MB")
    still_has(client, folder, invoice)
    ok(client.put(url, content=big[:limit]))


def test_a_longer_content_length_is_refused_before_reading(client, folder, monkeypatch):
    invoice = with_pdf(client)

    async def never(chunks, target):
        raise AssertionError("read")

    monkeypatch.setattr(pdf, "save", never)
    headers = {"Content-Length": str(20 * 1024 * 1024 + 1)}
    refused(client.put(f"{URL}/{invoice['id']}/pdf", content=b"%PDF-", headers=headers), 413)


def test_disk_full_is_507(client, folder, monkeypatch):
    invoice = with_pdf(client)

    def full(fd):
        raise OSError(errno.ENOSPC, "No space left on device")

    with monkeypatch.context() as m:
        m.setattr(pdf.os, "fsync", full)
        refused(client.put(f"{URL}/{invoice['id']}/pdf", content=FILE + b"2"), 507, "server disk full")
    still_has(client, folder, invoice)


def test_data_dir_not_writable_is_500_and_logged(client, folder, caplog):
    id = create(client)["id"]
    folder.write_text("a file where the folder should be")
    with caplog.at_level(logging.ERROR):
        refused(client.put(f"{URL}/{id}/pdf", content=FILE), 500, "internal error")
    assert "FileExistsError" in caplog.text
    assert get(client, id)["pdf_id"] is None


def test_archived_during_the_upload(client, folder, monkeypatch):
    invoice = with_pdf(client)
    real = pdf.save

    async def save(stream, target):
        size = await real(stream, target)
        sql("UPDATE money_invoices SET archived_at = now()")
        return size

    monkeypatch.setattr(pdf, "save", save)
    refused(client.put(f"{URL}/{invoice['id']}/pdf", content=FILE + b"2"), 404, "no such invoice")
    restore(client, invoice["id"])
    after = get(client, invoice["id"])
    assert after["pdf_id"] == invoice["pdf_id"]
    still_has(client, folder, after)


@pytest.fixture
def live(app, db, folder):
    """A real server in a thread: the test client can't cut a connection halfway."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.05)
    yield port
    server.should_exit = True
    thread.join(timeout=5)


def test_a_connection_cut_halfway_leaves_the_earlier_pdf(live, folder, caplog):
    token = os.environ["API_TOKEN"]
    with httpx.Client(base_url=f"http://127.0.0.1:{live}", headers={"Authorization": f"Bearer {token}"}) as client:
        invoice = with_pdf(client)
        head = (
            f"PUT {URL}/{invoice['id']}/pdf HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {token}\r\n"
            f"Content-Length: {len(FILE)}\r\n\r\n"
        )
        with socket.create_connection(("127.0.0.1", live)) as s:
            s.sendall(head.encode() + FILE[: len(FILE) // 2])
            deadline = time.monotonic() + 5
            while not any(n.endswith(".part") for n in files(folder)) and time.monotonic() < deadline:
                time.sleep(0.01)
            assert any(n.endswith(".part") for n in files(folder))  # it was being written
        deadline = time.monotonic() + 5
        while len(files(folder)) > 1 and time.monotonic() < deadline:
            time.sleep(0.02)
        still_has(client, folder, invoice)
    assert "Traceback" not in caplog.text


# ---- Database down -------------------------------------------------------------------------------------------------


def test_every_route_answers_503_with_the_database_down(monkeypatch):
    from spaternum.main import create_app

    monkeypatch.setenv("DATABASE_URL", "postgresql://nobody@127.0.0.1:1/none")
    monkeypatch.setattr(database, "TIMEOUT", 0.3)
    token = os.environ["API_TOKEN"]
    with TestClient(create_app(), headers={"Authorization": f"Bearer {token}"}) as c:
        for method, path, options in [
            ("GET", f"{URL}?book=business", {}),
            ("POST", URL, {"json": new()}),
            ("GET", f"{URL}/{UNKNOWN}", {}),
            ("PATCH", f"{URL}/{UNKNOWN}", {"json": {}}),
            ("POST", f"{URL}/{UNKNOWN}/paid", {"json": {"paid_on": "2026-12-20"}}),
            ("POST", f"{URL}/{UNKNOWN}/unpaid", {}),
            ("POST", f"{URL}/{UNKNOWN}/entry", {"json": {"category_id": CLIENT_WORK}}),
            ("POST", f"{URL}/{UNKNOWN}/archive", {}),
            ("PUT", f"{URL}/{UNKNOWN}/pdf", {"content": FILE}),
            ("GET", f"{URL}/{UNKNOWN}/pdf", {}),
            ("GET", "/api/money/totals/invoices?book=business", {}),
            ("GET", "/api/money/csv?file=summary&book=business&year=2026", {}),
            ("GET", "/api/archive?type=invoice", {}),
        ]:
            response = c.request(method, path, **options)
            assert response.status_code == 503, (method, path, response.text)
