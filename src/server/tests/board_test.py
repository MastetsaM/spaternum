"""The board's rules: durations through the API, order, the feature check, archived projects, live events,
comments, blocked, latest write wins (planning/specs/agile-dashboard/01-server_spec.md). Routes and shapes are
board_contract_test.py's."""

import json
from contextlib import contextmanager
from uuid import UUID

import psycopg
import pytest
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum.board import data
from spaternum.projects import data as projects_data

TABLES = "board_comments, board_moves, board_cards, board_features"


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture(autouse=True)
def empty():
    sql(f"TRUNCATE {TABLES}, projects")
    yield
    sql(f"TRUNCATE {TABLES}, projects")


def project(name="Spaternum"):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        return str(projects_data.create(conn, name, "")["id"])


def archive_project(id):
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        assert projects_data.archive(conn, id)


def restore_project(id):
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        assert projects_data.restore(conn, id)


def card(client, project_id, **fields):
    response = client.post(f"/api/board/projects/{project_id}/cards", json={"title": "Fix login", **fields})
    assert response.status_code == 201, response.text
    return response.json()


def feature(client, project_id, name="Notes"):
    response = client.post(f"/api/board/projects/{project_id}/features", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


def age(card_id, days, column_days=None):
    """Pretends the card was created `days` ago (its creation row and created_at); `column_days` puts its last move
    that many days ago instead of the creation."""
    sql("UPDATE board_cards SET created_at = now() - make_interval(days => %s) WHERE id = %s", (days, card_id))
    sql(
        "UPDATE board_moves SET moved_at = now() - make_interval(days => %s) WHERE card_id = %s AND from_column IS NULL",
        (days, card_id),
    )
    if column_days is not None:
        sql(
            "UPDATE board_moves SET moved_at = now() - make_interval(days => %s)"
            " WHERE id = (SELECT max(id) FROM board_moves WHERE card_id = %s)",
            (column_days, card_id),
        )


def titles(cards):
    return [c["title"] for c in cards]


@contextmanager
def events():
    """Collects the board events sent on the `sync` channel while the block runs."""
    got: list[dict] = []
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        yield got
        for n in listener.notifies(timeout=0.5):
            payload = json.loads(n.payload)
            if payload.get("type") == "board":
                got.append(payload)


def rows():
    return {t: sql(f"SELECT * FROM {t} ORDER BY 1") for t in TABLES.split(", ")}


# ---- Durations through the API ------------------------------------------------------------------------------


def test_durations_come_from_the_history(client):
    p = project()
    c = card(client, p)
    client.post(f"/api/board/cards/{c['id']}/move", json={"column": "analysis"})
    age(c["id"], 5, column_days=3)
    got = client.get(f"/api/board/cards/{c['id']}").json()
    assert (got["step_days"], got["total_days"]) == (3, 5)
    listed = client.get(f"/api/board/projects/{p}/cards").json()[0]
    assert (listed["step_days"], listed["total_days"]) == (3, 5)


def test_done_stops_the_clocks_and_leaving_restarts_the_step(client):
    c = card(client, project(), column="review")
    age(c["id"], 4)
    done = client.post(f"/api/board/cards/{c['id']}/move", json={"column": "done"}).json()
    assert (done["step_days"], done["total_days"]) == (4, 4)
    sql("UPDATE board_moves SET moved_at = moved_at - interval '10 days' WHERE card_id = %s", (c["id"],))
    still = client.get(f"/api/board/cards/{c['id']}").json()
    assert (still["step_days"], still["total_days"]) == (4, 4)
    back = client.post(f"/api/board/cards/{c['id']}/move", json={"column": "in_progress"}).json()
    assert (back["step_days"], back["total_days"]) == (0, 4)


def test_card_without_history_counts_from_creation(client, caplog):
    c = card(client, project())
    sql("DELETE FROM board_moves WHERE card_id = %s", (c["id"],))
    sql("UPDATE board_cards SET created_at = now() - interval '2 days' WHERE id = %s", (c["id"],))
    got = client.get(f"/api/board/cards/{c['id']}").json()
    assert (got["step_days"], got["total_days"]) == (2, 2)
    assert "no history row" in caplog.text


# ---- Order within a column ----------------------------------------------------------------------------------


def test_order_groups_by_column_then_due_date_then_age(client):
    p = project()
    card(client, p, title="done one", column="done")
    undated_old = card(client, p, title="undated old")
    card(client, p, title="undated new")
    card(client, p, title="later", due_date="2027-03-01")
    card(client, p, title="overdue", due_date="2020-01-01")
    card(client, p, title="soon", due_date="2026-12-24")
    same_a = card(client, p, title="same day young", due_date="2027-01-10")
    same_b = card(client, p, title="same day old", due_date="2027-01-10")
    card(client, p, title="analysis one", column="analysis")
    age(undated_old["id"], 3)
    age(same_b["id"], 6)
    age(same_a["id"], 1)
    got = client.get(f"/api/board/projects/{p}/cards").json()
    assert titles(got) == [
        "overdue", "soon", "same day old", "same day young", "later", "undated old", "undated new",
        "analysis one", "done one",
    ]  # fmt: skip


def test_ties_keep_a_stable_order(client):
    p = project()
    made = [card(client, p, title=f"c{i}", due_date="2027-01-01")["id"] for i in range(5)]
    sql("UPDATE board_cards SET created_at = '2026-12-01T00:00Z' WHERE project_id = %s", (p,))
    sql("UPDATE board_moves SET moved_at = '2026-12-01T00:00Z' WHERE card_id = ANY(%s::uuid[])", (made,))
    first = client.get(f"/api/board/projects/{p}/cards").json()
    assert [c["id"] for c in first] == sorted(made)
    assert client.get(f"/api/board/projects/{p}/cards").json() == first


def test_all_boards_uses_the_same_order(client):
    a, b = project("A"), project("B")
    card(client, a, title="a undated")
    card(client, b, title="b dated", due_date="2027-01-01")
    card(client, b, title="b in review", column="review")
    assert titles(client.get("/api/board/cards").json()) == ["b dated", "a undated", "b in review"]


def test_answers_carry_no_internal_keys(client, app):
    p = project()
    card(client, p)
    with app.state.pool.connection() as conn:
        assert all("_total_seconds" not in c for c in data.list_cards(conn, p))


# ---- Feature check, filters, scoping ------------------------------------------------------------------------


def test_feature_of_another_project_is_refused_on_create_and_change(client):
    a, b = project("A"), project("B")
    other = feature(client, b)
    response = client.post(f"/api/board/projects/{a}/cards", json={"title": "x", "feature_id": other["id"]})
    assert response.status_code == 422
    assert response.json()["detail"] == "the feature belongs to another project"
    c = card(client, a)
    response = client.patch(f"/api/board/cards/{c['id']}", json={"feature_id": other["id"]})
    assert response.status_code == 422
    unknown = client.patch(f"/api/board/cards/{c['id']}", json={"feature_id": "00000000-0000-0000-0000-000000000001"})
    assert unknown.status_code == 422
    assert client.patch(f"/api/board/cards/{c['id']}", json={"feature_id": None}).status_code == 200


def test_filter_by_feature(client):
    p = project()
    notes, chat = feature(client, p, "Notes"), feature(client, p, "Chat")
    card(client, p, title="n", feature_id=notes["id"])
    card(client, p, title="c", feature_id=chat["id"])
    card(client, p, title="none")
    assert titles(client.get(f"/api/board/projects/{p}/cards", params={"feature": notes["id"]}).json()) == ["n"]
    assert titles(client.get("/api/board/cards", params={"feature": chat["id"]}).json()) == ["c"]


def test_card_reachable_only_through_its_project(client, app):
    a, b = project("A"), project("B")
    c = card(client, a)
    assert client.get(f"/api/board/projects/{b}/cards").json() == []
    a, b = UUID(a), UUID(b)
    with app.state.pool.connection() as conn:
        assert data.get_card(conn, c["id"], b) is None
        assert data.change_card(conn, c["id"], {"title": "x"}, b) is None
        assert data.move_card(conn, c["id"], "ready", b) is None
        assert data.add_comment(conn, c["id"], "hi", b) is None
        assert str(data.get_card(conn, c["id"], a)["id"]) == c["id"]
        assert data.get_card(conn, c["id"], str(a)) is not None  # an id as text scopes the same


def test_all_boards_lists_active_projects_with_names_and_filters(client):
    a, b = project("A"), project("B")
    card(client, a, title="in a")
    card(client, b, title="in b")
    got = client.get("/api/board/cards").json()
    assert {(c["title"], c["project_name"]) for c in got} == {("in a", "A"), ("in b", "B")}
    assert titles(client.get("/api/board/cards", params={"project": a}).json()) == ["in a"]


# ---- Archived projects --------------------------------------------------------------------------------------


def test_archived_project_hides_its_board_and_writes_nothing(client):
    a, b = project("A"), project("B")
    c = card(client, a, title="hidden")
    client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "note"})
    card(client, b, title="seen")
    before = rows()
    archive_project(a)

    assert titles(client.get("/api/board/cards").json()) == ["seen"]
    assert client.get("/api/board/cards", params={"project": a}).json() == []
    assert client.get(f"/api/board/projects/{a}/cards").status_code == 404
    comment_id = before["board_comments"][0]["id"]
    with events() as got:
        for response in (
            client.get(f"/api/board/cards/{c['id']}"),
            client.patch(f"/api/board/cards/{c['id']}", json={"title": "x"}),
            client.post(f"/api/board/cards/{c['id']}/move", json={"column": "ready"}),
            client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "x"}),
            client.patch(f"/api/board/comments/{comment_id}", json={"body": "x"}),
            client.post(f"/api/board/cards/{c['id']}/archive"),
        ):
            assert response.status_code == 404, response.request.url
    assert got == []
    assert rows() == before

    restore_project(a)
    back = client.get(f"/api/board/cards/{c['id']}").json()
    assert (back["title"], back["column"], back["comment_count"]) == ("hidden", "backlog", 1)
    assert rows() == before


def test_unknown_project_filter_gives_empty_list(client):
    card(client, project())
    assert client.get("/api/board/cards", params={"project": "00000000-0000-0000-0000-000000000009"}).json() == []


# ---- Live events --------------------------------------------------------------------------------------------


def test_every_write_sends_one_board_event_for_its_project(client):
    p, other = project("A"), project("B")
    expected = [{"type": "board", "project": p}]

    def one_event(call):
        with events() as got:
            response = call()
            assert response.status_code < 300, response.text
        assert got == expected
        return response.json()

    f = one_event(lambda: client.post(f"/api/board/projects/{p}/features", json={"name": "Notes"}))
    one_event(lambda: client.patch(f"/api/board/features/{f['id']}", json={"name": "Notes v2"}))
    c = one_event(lambda: client.post(f"/api/board/projects/{p}/cards", json={"title": "x"}))
    one_event(lambda: client.patch(f"/api/board/cards/{c['id']}", json={"title": "y"}))
    one_event(lambda: client.post(f"/api/board/cards/{c['id']}/move", json={"column": "ready"}))
    m = one_event(lambda: client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "hi"}))
    one_event(lambda: client.patch(f"/api/board/comments/{m['id']}", json={"body": "hello"}))
    one_event(lambda: client.post(f"/api/board/cards/{c['id']}/archive"))
    one_event(lambda: client.post(f"/api/archive/board/{c['id']}/restore"))
    assert other != p


def test_no_op_writes_send_nothing(client):
    p = project()
    f = feature(client, p)
    c = card(client, p, title="same", column="ready")
    m = client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "hi"}).json()
    with events() as got:
        assert client.post(f"/api/board/cards/{c['id']}/move", json={"column": "ready"}).status_code == 200
        assert client.patch(f"/api/board/cards/{c['id']}", json={}).status_code == 200
        same = client.patch(f"/api/board/cards/{c['id']}", json={"title": "same", "blocked": False})
        assert same.status_code == 200
        assert client.patch(f"/api/board/comments/{m['id']}", json={"body": "hi"}).status_code == 200
        assert client.patch(f"/api/board/features/{f['id']}", json={"name": "Notes"}).status_code == 200
    assert got == []
    assert same.json()["updated_at"] == c["updated_at"]


def test_failed_writes_send_nothing(client):
    a, b = project("A"), project("B")
    other = feature(client, b)
    feature(client, a, "Taken")
    c = card(client, a)
    with events() as got:
        assert client.post(f"/api/board/projects/{a}/cards", json={"title": " "}).status_code == 422
        assert client.post(f"/api/board/projects/{a}/cards", json={"title": "x", "feature_id": other["id"]}).status_code == 422
        assert client.patch(f"/api/board/cards/{c['id']}", json={"blocked_reason": "why"}).status_code == 422
        assert client.post(f"/api/board/cards/{c['id']}/move", json={"column": "nowhere"}).status_code == 422
        assert client.post(f"/api/board/projects/{a}/features", json={"name": "taken"}).status_code == 409
    assert got == []
    assert client.get(f"/api/board/projects/{a}/cards").json()[0]["title"] == "Fix login"


# ---- Comments -----------------------------------------------------------------------------------------------


def test_comment_edit_marks_edited_only_on_a_real_change(client):
    c = card(client, project())
    m = client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "first"}).json()
    assert m["edited_at"] is None
    same = client.patch(f"/api/board/comments/{m['id']}", json={"body": "  first  "}).json()
    assert (same["edited_at"], same["updated_at"]) == (None, m["updated_at"])
    edited = client.patch(f"/api/board/comments/{m['id']}", json={"body": "second"}).json()
    assert edited["body"] == "second" and edited["edited_at"] is not None


def test_comments_come_oldest_first(client):
    c = card(client, project())
    for body in ("one", "two", "three"):
        client.post(f"/api/board/cards/{c['id']}/comments", json={"body": body})
    sql("UPDATE board_comments SET created_at = created_at - interval '1 hour' WHERE body = 'three'")
    got = client.get(f"/api/board/cards/{c['id']}").json()
    assert [m["body"] for m in got["comments"]] == ["three", "one", "two"]


# ---- Blocked ------------------------------------------------------------------------------------------------


def test_unblocking_clears_the_reason(client):
    c = card(client, project(), blocked=True, blocked_reason="waiting on API")
    got = client.patch(f"/api/board/cards/{c['id']}", json={"blocked": False}).json()
    assert (got["blocked"], got["blocked_reason"]) == (False, "")


def test_reason_needs_the_card_blocked(client):
    p = project()
    response = client.post(f"/api/board/projects/{p}/cards", json={"title": "x", "blocked_reason": "why"})
    assert response.status_code == 422
    assert response.json()["detail"] == "a reason needs the card to be blocked"
    c = card(client, p)
    assert client.patch(f"/api/board/cards/{c['id']}", json={"blocked_reason": "why"}).status_code == 422
    both = client.patch(f"/api/board/cards/{c['id']}", json={"blocked": False, "blocked_reason": "why"})
    assert both.status_code == 422
    got = client.patch(f"/api/board/cards/{c['id']}", json={"blocked": True, "blocked_reason": "why"}).json()
    assert (got["blocked"], got["blocked_reason"]) == (True, "why")
    reason = client.patch(f"/api/board/cards/{c['id']}", json={"blocked_reason": "other"}).json()
    assert reason["blocked_reason"] == "other"
    assert client.patch(f"/api/board/cards/{c['id']}", json={"blocked": True, "blocked_reason": ""}).status_code == 200


# ---- Latest write wins --------------------------------------------------------------------------------------


def test_two_patches_of_different_fields_both_stay(client):
    c = card(client, project())
    client.patch(f"/api/board/cards/{c['id']}", json={"title": "from the phone"})
    client.patch(f"/api/board/cards/{c['id']}", json={"due_date": "2027-02-01"})
    client.post(f"/api/board/cards/{c['id']}/move", json={"column": "review"})
    got = client.get(f"/api/board/cards/{c['id']}").json()
    assert (got["title"], got["due_date"], got["column"]) == ("from the phone", "2027-02-01", "review")


def test_later_patch_of_the_same_field_wins(client):
    c = card(client, project())
    client.patch(f"/api/board/cards/{c['id']}", json={"title": "first"})
    client.patch(f"/api/board/cards/{c['id']}", json={"title": "second"})
    assert client.get(f"/api/board/cards/{c['id']}").json()["title"] == "second"
