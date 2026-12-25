"""Subscriptions' server rules (planning/specs/money/11-server2_spec.md): archived = locked, and the Archive page. The
model and the sync round trip are in money2_contract_test.py."""

import uuid

import psycopg
import pytest
from psycopg.rows import dict_row

from conftest import TEST_URL, later

T0 = "2026-12-25T10:00:00.000Z"
T1 = "2026-12-25T11:00:00.000Z"
T2 = "2026-12-25T12:00:00.000Z"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else cur.rowcount


@pytest.fixture(autouse=True)
def empty():
    sql("TRUNCATE money_subscriptions")
    yield
    sql("TRUNCATE money_subscriptions")


def subscription(**fields):
    return {
        "id": str(uuid.uuid4()), "book": "business", "name": "Adobe CC", "amount_cents": 1250, "currency": "EUR",
        "period_months": 1, "renews_on": "2027-01-31", "created_at": T0, "updated_at": T0, "_deleted": False, **fields,
    }  # fmt: skip


def push(client, *docs):
    response = client.post("/api/money/money_subscriptions/push", json=list(docs))
    assert response.status_code == 200, response.text
    return response.json()


def pull(client, seq=0):
    body = client.get(f"/api/money/money_subscriptions/pull?seq={seq}&limit=1000").json()
    return {d["id"]: d for d in body["documents"]}, body["checkpoint"]["seq"]


def archived(client):
    return client.get("/api/archive?type=subscription").json()


def test_an_archived_one_is_locked_and_the_server_row_comes_back(client):
    s = subscription()
    push(client, s)
    assert push(client, {**s, "_deleted": True, "updated_at": T1}) == []
    server = pull(client)[0][s["id"]]
    assert server["_deleted"] is True
    assert push(client, {**s, "name": "Edited", "updated_at": T2}) == [server]
    assert push(client, {**s, "name": "Edited", "_deleted": True, "updated_at": T2}) == [server]
    assert push(client, {**server, "updated_at": T2}) == []  # archived again as it is: fine
    assert sql("SELECT name, archived_at IS NOT NULL AS gone FROM money_subscriptions") == [
        {"name": "Adobe CC", "gone": True}
    ]


def test_latest_wins_on_an_active_one(client):
    s = subscription()
    push(client, s)
    assert push(client, {**s, "amount_cents": 1500, "updated_at": T1}) == []
    assert push(client, {**s, "amount_cents": 1, "updated_at": T0})[0]["amount_cents"] == 1500


def test_archive_page_lists_and_restores(client):
    s = subscription()
    push(client, s, subscription(name="Active"))
    push(client, {**s, "_deleted": True, "updated_at": T1})
    seq = pull(client)[1]
    [item] = archived(client)
    assert (item["module"], item["type"], item["id"], item["items"]) == ("money", "subscription", s["id"], 0)
    assert item["title"] == "Adobe CC · 12.50 EUR · every month"
    assert client.post(f"/api/archive/money/{s['id']}/restore").json() == {"status": "restored"}
    docs, _ = pull(client, seq)  # a new seq: devices pull it
    assert list(docs) == [s["id"]]
    assert docs[s["id"]]["_deleted"] is False and docs[s["id"]]["updated_at"] > T1
    assert archived(client) == []
    assert client.post(f"/api/archive/money/{s['id']}/restore").status_code == 404
    assert push(client, {**s, "name": "Back", "updated_at": later()}) == []


@pytest.mark.parametrize(
    "months,text", [(1, "every month"), (3, "every 3 months"), (12, "every year"), (24, "every 24 months")]
)
def test_the_period_in_the_title(client, months, text):
    push(client, subscription(period_months=months, currency="USD", _deleted=True))
    assert archived(client)[0]["title"] == f"Adobe CC · 12.50 USD · {text}"
