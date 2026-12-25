"""Invoice totals and the year's CSV files (planning/specs/money/11-server2_spec.md, "Totals and CSV"), each file
against its exact text."""

import csv
import io
import uuid
from decimal import Decimal

import psycopg
import pytest
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum.money.yearly import amount_cell, rate_cell, text_cell

ACME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OLD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
SITE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
CLIENT_WORK, SOFTWARE, HARDWARE = (f"00000000-0000-4000-8000-00000000000{n}" for n in (1, 2, 3))
SALARY = "00000000-0000-4000-8000-000000000007"

SUMMARY = "Part;Name;Income EUR;Expenses EUR;Net EUR;Amount EUR;Count\r\n"
ENTRIES = "Date;Kind;Category;Amount;Currency;Rate;Rate date;Amount EUR;Client;Project;Note\r\n"
INVOICES = "Number;Client;Date;Due;Paid on;Amount;Currency;Rate;Rate date;Amount EUR;PDF\r\n"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else cur.rowcount


def clean():
    sql("TRUNCATE money_invoices, money_entries, money_rates, clients, projects")
    sql("UPDATE money_categories SET hidden = false")


@pytest.fixture(autouse=True)
def empty():
    clean()
    sql("INSERT INTO clients (id, name, archived_at) VALUES (%s, 'Acme', NULL), (%s, 'Old & Co', now())", (ACME, OLD))
    sql("INSERT INTO projects (id, name, folder) VALUES (%s, 'Site', 'site')", (SITE,))
    sql("INSERT INTO money_rates VALUES ('2026-12-01', 'USD', 1.25)")
    yield
    clean()


def insert(table, row):
    names = ", ".join(row)
    values = ", ".join(f"%({n})s" for n in row)
    sql(f"INSERT INTO {table} ({names}) VALUES ({values})", row)


minute = iter(range(100_000))


def entry(day, kind, cents, **fields):
    created = f"2026-12-25T10:00:00.{next(minute):06d}Z"  # in the order of the calls
    row = {
        "id": uuid.uuid4(), "book": "business", "kind": kind, "occurred_on": day, "amount_cents": cents,
        "currency": "EUR", "created_at": created, "updated_at": created, "seq": 1, **fields,
    }  # fmt: skip
    insert("money_entries", row)


def invoice(number, day, cents, **fields):
    row = {
        "id": uuid.uuid4(), "book": "business", "number": number, "client_id": ACME, "occurred_on": day, "due_on": day,
        "amount_cents": cents, "currency": "EUR", **fields,
    }  # fmt: skip
    insert("money_invoices", row)


def file(client, name, book="business", year=2026):
    response = client.get(f"/api/money/csv?file={name}&book={book}&year={year}")
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8")
    assert text[0] == "\ufeff"
    return text[1:]


def totals(client, **params):
    response = client.get("/api/money/totals/invoices", params={"book": "business", **params})
    assert response.status_code == 200, response.text
    body = response.json()
    return [body[k] for k in ("paid_count", "paid_cents", "unpaid_count", "unpaid_cents", "waiting")]


# ---- Cells ---------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "cents,text",
    [(0, "0,00"), (5, "0,05"), (-5, "-0,05"), (-1250, "-12,50"), (120000, "1200,00"), (None, ""),
     (1_000_000_000_000, "10000000000,00")],
)  # fmt: skip
def test_amount_cell(cents, text):
    assert amount_cell(cents) == text


def test_rate_cell():
    assert [rate_cell(r) for r in (None, Decimal(1), Decimal("1.0823"), Decimal("1E+3"))] == ["", "1", "1,0823", "1000"]


def test_text_cell_never_starts_a_formula():
    for text in ("=1+1", "+351 9", "-5", "@x", "\tx", "\rx"):
        assert text_cell(text) == "'" + text
    assert [text_cell(t) for t in (None, "", "a=1", "FT-1")] == ["", "", "a=1", "FT-1"]


# ---- Invoice totals ------------------------------------------------------------------------------------------------


def test_invoice_totals(client):
    invoice("1", "2025-12-31", 100)
    invoice("2", "2026-01-01", 1000, paid_on="2027-01-05")  # by the invoice's own date, not the day it was paid
    invoice("3", "2026-12-31", 2000)
    invoice("4", "2027-01-01", 4000)
    invoice("5", "2026-06-01", 8000, archived_at="2026-12-01T00:00:00Z")
    invoice("6", "2026-06-01", 16000, currency="USD")  # no rate: waits
    invoice("7", "2026-06-01", 32000, currency="USD", paid_on="2026-06-02")
    invoice("8", "2026-06-01", 64000, book="personal")
    year = {"from": "2026-01-01", "to": "2026-12-31"}
    assert totals(client, **year) == [2, 1000, 2, 2000, 2]
    assert totals(client, book="personal", **year) == [0, 0, 1, 64000, 0]
    assert totals(client) == [2, 1000, 4, 6100, 2]
    assert totals(client, to="2025-12-31") == [0, 0, 1, 100, 0]


# ---- CSV -----------------------------------------------------------------------------------------------------------


def seed():
    entry("2025-12-31", "income", 7)
    entry("2027-01-01", "income", 7)
    entry("2026-12-01", "income", 100000, category_id=CLIENT_WORK, client_id=OLD, project_id=SITE, note="Invoice 1")
    entry("2026-12-01", "expense", 250000, category_id=HARDWARE, note='Desk; "oak"\nsecond line')
    entry("2026-12-01", "expense", 1250, category_id=SOFTWARE, currency="USD", client_id=ACME, note="=1+1")
    entry("2026-11-01", "expense", 999, category_id=SOFTWARE, currency="USD")  # no rate: waits
    entry("2026-12-31", "expense", 5)
    entry("2026-12-31", "transfer", 30000, to_book="personal", note="Pay")
    entry("2026-01-01", "transfer", 40, book="personal", to_book="business")
    entry("2026-12-02", "income", 1, archived_at="2026-12-03T00:00:00Z")
    entry("2026-12-02", "income", 50000, book="personal", category_id=SALARY)
    sql("UPDATE money_categories SET hidden = true WHERE id = %s", (HARDWARE,))


def test_entries_file(client):
    seed()
    assert file(client, "entries") == ENTRIES + (
        "2026-01-01;Transfer in;;0,40;EUR;1;2026-01-01;0,40;;;\r\n"
        "2026-11-01;Expense;Software;9,99;USD;;;;;;\r\n"
        "2026-12-01;Income;Client work;1000,00;EUR;1;2026-12-01;1000,00;Old & Co;Site;Invoice 1\r\n"
        '2026-12-01;Expense;Hardware;2500,00;EUR;1;2026-12-01;2500,00;;;"Desk; ""oak""\nsecond line"\r\n'
        "2026-12-01;Expense;Software;12,50;USD;1,25;2026-12-01;10,00;Acme;;'=1+1\r\n"
        "2026-12-31;Expense;;0,05;EUR;1;2026-12-31;0,05;;;\r\n"
        "2026-12-31;Transfer out;;300,00;EUR;1;2026-12-31;300,00;;;Pay\r\n"
    )
    assert file(client, "entries", "personal") == ENTRIES + (
        "2026-01-01;Transfer out;;0,40;EUR;1;2026-01-01;0,40;;;\r\n"
        "2026-12-02;Income;Salary;500,00;EUR;1;2026-12-02;500,00;;;\r\n"
        "2026-12-31;Transfer in;;300,00;EUR;1;2026-12-31;300,00;;;Pay\r\n"
    )


def seed_invoices():
    invoice("FT 2026/2", "2026-12-01", 125000, currency="USD", due_on="2027-01-01", paid_on="2027-01-02")
    invoice("+1", "2026-12-01", 5, client_id=OLD, pdf_id=uuid.uuid4())
    invoice("FT 2026/1", "2026-11-01", 100, currency="USD")
    invoice("FT 2025/9", "2025-12-31", 100)
    invoice("FT 2026/8", "2026-12-01", 100, archived_at="2026-12-03T00:00:00Z")
    invoice("P 1", "2026-12-01", 100, book="personal")


def test_invoices_file(client):
    seed_invoices()
    assert file(client, "invoices") == INVOICES + (
        "FT 2026/1;Acme;2026-11-01;2026-11-01;;1,00;USD;;;;no\r\n"
        "'+1;Old & Co;2026-12-01;2026-12-01;;0,05;EUR;1;2026-12-01;0,05;yes\r\n"
        "FT 2026/2;Acme;2026-12-01;2027-01-01;2027-01-02;1250,00;USD;1,25;2026-12-01;1000,00;no\r\n"
    )


def test_summary_file(client):
    seed()
    seed_invoices()
    entry("2026-12-31", "expense", 1, category_id=uuid.uuid4())  # its category hasn't synced yet
    assert file(client, "summary") == SUMMARY + (
        "Total;;1000,00;2510,06;-1510,06;;\r\n"
        "Category;Client work;1000,00;0,00;1000,00;;\r\n"
        "Category;Hardware (archived);0,00;2500,00;-2500,00;;\r\n"
        "Category;Software;0,00;10,00;-10,00;;\r\n"
        "Category;Unknown category;0,00;0,01;-0,01;;\r\n"
        "Category;No category;0,00;0,05;-0,05;;\r\n"
        "Transfers;In;;;;0,40;\r\n"
        "Transfers;Out;;;;300,00;\r\n"
        "Invoices;Paid;;;;1000,00;1\r\n"
        "Invoices;Unpaid;;;;0,05;2\r\n"
        "Not counted;Entries;;;;;1\r\n"
        "Not counted;Invoices;;;;;1\r\n"
    )


EMPTY_SUMMARY = (
    "Total;;0,00;0,00;0,00;;\r\n"
    "Transfers;In;;;;0,00;\r\n"
    "Transfers;Out;;;;0,00;\r\n"
    "Invoices;Paid;;;;0,00;0\r\n"
    "Invoices;Unpaid;;;;0,00;0\r\n"
)


@pytest.mark.parametrize("year", [1, 2024, 9999])
def test_an_empty_year(client, year):
    seed()
    seed_invoices()
    assert file(client, "entries", year=year) == ENTRIES
    assert file(client, "invoices", year=year) == INVOICES
    assert file(client, "summary", year=year) == SUMMARY + EMPTY_SUMMARY


def test_a_year_with_only_uncategorised_entries(client):
    entry("2026-12-31", "income", 5)
    assert "Category;No category;0,05;0,00;0,05;;\r\n" in file(client, "summary")


def cents(cell):
    return int(cell.replace(",", ""))


@pytest.mark.parametrize("book", ["business", "personal"])
def test_the_summary_equals_the_totals_routes(client, book):
    seed()
    seed_invoices()
    rows = list(csv.reader(io.StringIO(file(client, "summary", book), newline=""), delimiter=";"))[1:]
    found = {(r[0], r[1]): r[2:] for r in rows}
    year = "from=2026-01-01&to=2026-12-31"
    [sums] = client.get(f"/api/money/totals?book={book}&{year}").json()["books"]
    bills = client.get(f"/api/money/totals/invoices?book={book}&{year}").json()
    income, expense = sums["income_cents"], sums["expense_cents"]
    assert [cents(c) for c in found["Total", ""][:3]] == [income, expense, income - expense]
    assert cents(found["Transfers", "In"][3]) == sums["transfer_in_cents"]
    assert cents(found["Transfers", "Out"][3]) == sums["transfer_out_cents"]
    categories = sorted((cents(r[2]), cents(r[3])) for r in rows if r[0] == "Category")
    assert categories == sorted((c["income_cents"], c["expense_cents"]) for c in sums["by_category"])
    for name in ("paid", "unpaid"):
        cells = found["Invoices", name.capitalize()]
        assert (cents(cells[3]), int(cells[4])) == (bills[f"{name}_cents"], bills[f"{name}_count"])
    assert int(found.get(("Not counted", "Entries"), [0])[-1]) == sums["waiting"]
    assert int(found.get(("Not counted", "Invoices"), [0])[-1]) == bills["waiting"]
