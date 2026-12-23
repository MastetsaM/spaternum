"""Security and bug hunt on the board (agile dashboard) — each test here is a bug found on 2026-12-23 and FAILS until
it is fixed. Specs: planning/specs/agile-dashboard_spec.md, planning/specs/agile-dashboard/ (00-contract, 01-server,
02-mcp). Sound areas found in the same hunt are already covered by board_test.py, board_contract_test.py and
board_mcp_test.py, so they aren't repeated here."""

import dataclasses
import json
import os
import threading
import time

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from board_mcp_test import ACCEPT, CLAUDE, post, project, sql
from conftest import TEST_URL
from spaternum.board import data

API = {"Authorization": f"Bearer {os.environ['API_TOKEN']}"}


@pytest.fixture(autouse=True)
def empty():
    sql("TRUNCATE board_comments, board_moves, board_cards, board_features, projects")
    yield
    sql("TRUNCATE board_comments, board_moves, board_cards, board_features, projects")


@pytest.fixture
def c(app, db):
    """The real app with Claude access on; server errors come back as 500 answers, as on the Pi."""
    app.state.settings = dataclasses.replace(app.state.settings, claude_token=CLAUDE)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def new_card(c, pid, **fields):
    response = c.post(f"/api/board/projects/{pid}/cards", json={"title": "Fix login", **fields}, headers=API)
    assert response.status_code == 201, response.text
    return response.json()


def tool(c, name, /, folder="spaternum", **arguments):
    response = post(c, {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}},
                    folder=folder)  # fmt: skip
    assert response.status_code == 200, response.text
    return response.json()["result"]


# ---- API: input that reaches Postgres unchecked → 500 -------------------------------------------------------
# Postgres text can't hold a NUL (\x00) character; the routes don't refuse it, psycopg raises DataError, the
# middleware answers 500 "internal error". Spec (01-server, Error paths): bad input is 4xx with a message, never 500.


@pytest.mark.parametrize(
    "what, method, path, body",
    [
        ("card title", "post", "/api/board/projects/{pid}/cards", {"title": "a\x00b"}),
        ("card description", "post", "/api/board/projects/{pid}/cards", {"title": "a", "description": "x\x00"}),
        ("blocked reason", "post", "/api/board/projects/{pid}/cards",
         {"title": "a", "blocked": True, "blocked_reason": "x\x00"}),
        ("title change", "patch", "/api/board/cards/{cid}", {"title": "x\x00"}),
        ("comment", "post", "/api/board/cards/{cid}/comments", {"body": "x\x00"}),
        ("comment edit", "patch", "/api/board/comments/{mid}", {"body": "y\x00"}),
        ("feature name", "post", "/api/board/projects/{pid}/features", {"name": "f\x00"}),
        ("spec path", "post", "/api/board/projects/{pid}/features", {"name": "g", "spec_path": "a\x00.md"}),
    ],
)  # fmt: skip
def test_nul_character_in_board_text_is_4xx_not_500(c, what, method, path, body):
    pid = str(project()["id"])
    cid = new_card(c, pid)["id"]
    mid = c.post(f"/api/board/cards/{cid}/comments", json={"body": "hi"}, headers=API).json()["id"]
    response = getattr(c, method)(path.format(pid=pid, cid=cid, mid=mid), json=body, headers=API)
    assert 400 <= response.status_code < 500, f"{what}: {response.status_code} {response.text}"


def test_lone_surrogate_in_json_body_is_4xx_not_500(c):
    """'\\ud800' is valid JSON but not valid Unicode: pydantic refuses it, then FastAPI fails to encode its own 422
    answer (UnicodeEncodeError) → 500. Comes from the shared validation-error path, so every route has it."""
    pid = str(project()["id"])
    response = c.post(f"/api/board/projects/{pid}/cards", content='{"title": "a\\ud800"}',
                      headers={**API, "content-type": "application/json"})  # fmt: skip
    assert 400 <= response.status_code < 500, response.text


# ---- MCP ----------------------------------------------------------------------------------------------------


def test_mcp_project_header_with_nul_is_404_not_500(c):
    """02-mcp: a folder header with odd characters → 404, as any unknown folder. A NUL makes _project_of's query
    raise DataError, which isn't caught in the wrapper → 500."""
    project()
    response = post(c, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, folder="spaternum\x00")
    assert response.status_code == 404, response.text


def test_mcp_nul_in_tool_argument_is_a_tool_error_with_a_message(c):
    """The SDK catches the DataError, but Claude only gets "Error executing tool create_card" — no reason, so it
    can't correct itself (02-mcp: bad input is a clear tool error)."""
    project()
    result = tool(c, "create_card", title="a\x00b")
    assert result["isError"]
    text = result["content"][0]["text"]
    assert text.removeprefix("Error executing tool create_card").strip(" :"), text


# ---- Feature spec path outside the project ------------------------------------------------------------------
# The contract calls spec_path "path inside the project", but neither the API nor MCP checks it. The reader (server
# projects/files.read) refuses to open such a path, so nothing leaks today; the client shows it as a working link
# whenever the project's tree can't be read (display.specState with files=null).


@pytest.mark.parametrize("spec_path", ["../../etc/passwd", "/etc/passwd", "planning/../../other/x.md"])
def test_api_refuses_spec_path_outside_the_project(c, spec_path):
    pid = str(project()["id"])
    response = c.post(f"/api/board/projects/{pid}/features", json={"name": "Notes", "spec_path": spec_path}, headers=API)
    assert response.status_code == 422, response.text


def test_mcp_refuses_spec_path_outside_the_project(c):
    project()
    result = tool(c, "create_feature", name="Notes", spec_path="../../etc/passwd")
    assert result["isError"], result


# ---- Races: no row lock between reading the card and writing it ---------------------------------------------
# data._card_row reads the card with a plain SELECT; the UPDATE that follows matches on id only. A write that waits
# behind another transaction's lock then applies to whatever the row became (READ COMMITTED).


def _in_thread(work):
    box = {}

    def run():
        with psycopg.connect(TEST_URL, row_factory=dict_row) as conn:
            box["result"] = work(conn)

    thread = threading.Thread(target=run)
    thread.start()
    return thread, box


def test_card_archived_during_an_edit_is_not_changed(c):
    """The app archives a card while Claude (MCP) edits it: the edit lands on the archived card and a board event
    goes out for a card that's no longer on the board. Expected: the edit finds no card (None → 404 / no such card)."""
    pid = project()["id"]
    cid = new_card(c, pid)["id"]
    with psycopg.connect(TEST_URL, row_factory=dict_row) as a:
        assert data.archive_card(a, cid) is not None  # holds the row lock, not committed yet
        thread, box = _in_thread(lambda b: data.change_card(b, cid, {"title": "edited"}, pid))
        time.sleep(0.5)  # b has read the card (still on the board) and waits on the lock
        a.commit()
    thread.join(10)
    row = sql("SELECT title, archived_at FROM board_cards WHERE id = %s", (cid,))[0]
    assert row["archived_at"] is not None
    assert box.get("result") is None and row["title"] == "Fix login", f"archived card changed: {row['title']!r}"


def test_two_moves_at_once_keep_the_history_chain(c):
    """Two moves of the same card at once (app drag + Claude): both read the old column, so the second history row
    says from 'backlog' although the card was already in 'review', and a move to the same column adds a row and
    resets the step. Expected: each row's from_column is the previous row's to_column."""
    pid = project()["id"]
    cid = new_card(c, pid)["id"]
    with psycopg.connect(TEST_URL, row_factory=dict_row) as a:
        data.move_card(a, cid, "review", pid)  # not committed yet
        thread, _ = _in_thread(lambda b: data.move_card(b, cid, "review", pid))
        time.sleep(0.5)
        a.commit()
    thread.join(10)
    moves = sql("SELECT from_column, to_column FROM board_moves WHERE card_id = %s ORDER BY id", (cid,))
    for before, after in zip(moves, moves[1:]):
        assert after["from_column"] == before["to_column"] != after["to_column"], moves


# ---- Added with the fixes (spec review, 2026-12-23) ---------------------------------------------------------


def test_feature_change_refuses_spec_path_outside_the_project(c):
    pid = str(project()["id"])
    fid = c.post(f"/api/board/projects/{pid}/features", json={"name": "Notes"}, headers=API).json()["id"]
    response = c.patch(f"/api/board/features/{fid}", json={"spec_path": "..\\..\\x.md"}, headers=API)
    assert response.status_code == 422, response.text
    ok = c.patch(f"/api/board/features/{fid}", json={"spec_path": "planning/specs/notes_spec.md"}, headers=API)
    assert ok.status_code == 200, ok.text


def test_card_of_an_archived_project_is_not_restored(c):
    """01-server: archived projects' cards stay hidden; restoring one of them gives 404 and changes nothing."""
    from spaternum.projects import data as projects_data

    pid = project()["id"]
    cid = new_card(c, pid)["id"]
    assert c.post(f"/api/board/cards/{cid}/archive", headers=API).status_code == 200
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        assert projects_data.archive(conn, pid)
    assert c.post(f"/api/archive/board/{cid}/restore", headers=API).status_code == 404
    assert sql("SELECT archived_at FROM board_cards WHERE id = %s", (cid,))[0]["archived_at"] is not None


def test_mcp_unblock_with_a_reason_is_refused_as_in_rest(c):
    project()
    card = tool(c, "create_card", title="Ship")
    cid = json.loads(card["content"][0]["text"])["id"]
    result = tool(c, "set_blocked", card_id=cid, blocked=False, reason="waiting")
    assert result["isError"] and "reason" in result["content"][0]["text"], result
