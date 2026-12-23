"""Claude's access to the board through /mcp (planning/specs/agile-dashboard/02-mcp_spec.md): the auth wrapper, the
eleven tools scoped to the request's project, the log line per call, and errors as tool errors (criterion 11)."""

import dataclasses
import json
import logging
import os

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import OperationalError
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum import live
from spaternum.board import data
from spaternum.projects import data as projects_data

CLAUDE = "claude-test-token-0123456789"
NOBODY = "00000000-0000-0000-0000-000000000000"
ACCEPT = {"Accept": "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18"}
TOOLS = {
    "list_cards", "get_card", "create_card", "move_card", "set_blocked", "set_due_date", "edit_card", "add_comment",
    "list_features", "create_feature", "set_feature",
}  # fmt: skip


def sql(query, params=()):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture(autouse=True)
def empty():
    sql("TRUNCATE board_comments, board_moves, board_cards, board_features, projects")
    yield
    sql("TRUNCATE board_comments, board_moves, board_cards, board_features, projects")


def project(name="Spaternum"):
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        return projects_data.create(conn, name, "")


def archive_project(id):
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        assert projects_data.archive(conn, id)


@pytest.fixture
def mcp(app):
    """The real app (create_app) with Claude access on."""
    app.state.settings = dataclasses.replace(app.state.settings, claude_token=CLAUDE)
    with TestClient(app) as c:
        yield c


def post(c, body, folder="spaternum", token=CLAUDE, path="/mcp", **headers):
    sent = {**ACCEPT, **headers}
    if token is not None:
        sent["Authorization"] = f"Bearer {token}"
    if folder is not None:
        sent["X-Spaternum-Project"] = folder
    return c.post(path, headers=sent, json=body, follow_redirects=False)


def rpc(c, method, params=None, **kw):
    response = post(c, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, **kw)
    assert response.status_code == 200, response.text
    return response.json()


def call(c, tool, folder="spaternum", **arguments):
    """(failed, value): the tool's JSON answer, or its error text (without the SDK's "Error executing tool x: ")."""
    result = rpc(c, "tools/call", {"name": tool, "arguments": arguments}, folder=folder)["result"]
    text = result["content"][0]["text"] if result["content"] else ""
    if result.get("isError"):
        return True, text.removeprefix(f"Error executing tool {tool}: ")
    return False, json.loads(text)


def ok(c, tool, folder="spaternum", **arguments):
    failed, value = call(c, tool, folder, **arguments)
    assert not failed, value
    return value


def error(c, tool, folder="spaternum", **arguments):
    failed, value = call(c, tool, folder, **arguments)
    assert failed, value
    return value


# ---- Auth wrapper -------------------------------------------------------------------------------------------


INITIALIZE = {
    "jsonrpc": "2.0", "id": 1, "method": "initialize",
    "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}},
}  # fmt: skip


@pytest.mark.parametrize("path", ["/mcp", "/mcp/"])
def test_initialize_works_with_a_tailscale_host_through_the_real_wrapper(mcp, path):
    project()
    response = post(mcp, INITIALIZE, path=path, Host="raspberrypi.example.ts.net",
                    Origin="https://raspberrypi.example.ts.net")  # fmt: skip
    assert response.status_code == 200, response.text
    assert response.json()["result"]["serverInfo"]["name"] == "spaternum"


def test_switched_off_refuses_everything(app):
    """No CLAUDE_TOKEN (the test .env has none) → off, even with a token that would otherwise be right."""
    project()
    assert app.state.settings.claude_access is False
    with TestClient(app) as c:
        for token in (CLAUDE, os.environ["API_TOKEN"], None):
            response = post(c, INITIALIZE, token=token)
            assert (response.status_code, response.json()) == (403, {"detail": "Claude access is off"})


@pytest.mark.parametrize("token", [None, "", "wrong", "API"])
def test_missing_wrong_or_app_token_is_refused(mcp, token):
    project()
    if token == "API":
        token = os.environ["API_TOKEN"]
    response = post(mcp, INITIALIZE, token=token)
    assert (response.status_code, response.json()) == (401, {"detail": "bad or missing token"})


def test_claude_token_never_opens_the_api(mcp):
    response = mcp.get("/api/board/cards", headers={"Authorization": f"Bearer {CLAUDE}"})
    assert response.status_code == 401


def test_get_is_checked_too(mcp):
    assert mcp.get("/mcp").status_code == 401


def test_missing_project_header_is_400(mcp):
    response = post(mcp, INITIALIZE, folder=None)
    assert (response.status_code, response.json()) == (400, {"detail": "X-Spaternum-Project is missing"})


@pytest.mark.parametrize("folder", ["nope", "../spaternum", "spaternum ", "Spaternum", "gone"])
def test_unknown_or_archived_folder_is_404(mcp, folder):
    project()
    archive_project(project("Gone")["id"])
    response = post(mcp, INITIALIZE, folder=folder)
    assert (response.status_code, response.json()) == (404, {"detail": "no such project"})


def test_refusals_are_logged_without_the_token(mcp, caplog):
    post(mcp, INITIALIZE, token="a-secret-guess")
    assert "bad or missing token" in caplog.text
    assert "a-secret-guess" not in caplog.text


# ---- Tools --------------------------------------------------------------------------------------------------


def test_tools_list_shows_exactly_the_eleven_board_tools(mcp):
    project()
    tools = rpc(mcp, "tools/list")["result"]["tools"]
    assert {t["name"] for t in tools} == TOOLS
    assert not any("archive" in t["name"] for t in tools)
    assert "in_progress" in next(t for t in tools if t["name"] == "move_card")["description"]


def test_list_create_move_comment_on_its_own_board(mcp):
    project()
    created = ok(mcp, "create_card", title="  Fix login  ", description="**now**", due_date="2026-12-30")
    assert (created["title"], created["column"], created["due_date"], created["description"]) == (
        "Fix login", "backlog", "2026-12-30", "**now**")  # fmt: skip
    moved = ok(mcp, "move_card", card_id=created["id"], column="in_progress")
    assert moved["column"] == "in_progress"
    comment = ok(mcp, "add_comment", card_id=created["id"], body="started")
    assert (comment["body"], comment["card_id"]) == ("started", created["id"])
    listed = ok(mcp, "list_cards")
    assert [(c["id"], c["column"], c["comment_count"]) for c in listed] == [(created["id"], "in_progress", 1)]
    assert ok(mcp, "list_cards", column="backlog") == []
    detail = ok(mcp, "get_card", card_id=created["id"])
    assert [m["body"] for m in detail["comments"]] == ["started"]
    assert sql("SELECT from_column, to_column FROM board_moves ORDER BY id") == [
        {"from_column": None, "to_column": "backlog"}, {"from_column": "backlog", "to_column": "in_progress"}]  # fmt: skip


def test_create_in_any_column_and_edit_block_due_date(mcp):
    project()
    card = ok(mcp, "create_card", title="Ship", column="done")
    assert card["column"] == "done"
    blocked = ok(mcp, "set_blocked", card_id=card["id"], blocked=True, reason="waiting on API")
    assert (blocked["blocked"], blocked["blocked_reason"]) == (True, "waiting on API")
    unblocked = ok(mcp, "set_blocked", card_id=card["id"], blocked=False)
    assert (unblocked["blocked"], unblocked["blocked_reason"]) == (False, "")
    assert ok(mcp, "set_due_date", card_id=card["id"], due_date="2027-01-05")["due_date"] == "2027-01-05"
    assert ok(mcp, "set_due_date", card_id=card["id"], due_date=None)["due_date"] is None
    edited = ok(mcp, "edit_card", card_id=card["id"], description="x" * 5000)
    assert (edited["title"], len(edited["description"])) == ("Ship", 5000)
    assert ok(mcp, "edit_card", card_id=card["id"], title="Shipped")["title"] == "Shipped"


def test_features(mcp):
    project()
    feature = ok(mcp, "create_feature", name="Notes", spec_path="planning/specs/notes_spec.md")
    assert (feature["name"], feature["spec_path"]) == ("Notes", "planning/specs/notes_spec.md")
    assert ok(mcp, "list_features") == [feature]
    assert error(mcp, "create_feature", name="notes") == "a feature named 'notes' already exists"
    card = ok(mcp, "create_card", title="A", feature_id=feature["id"])
    assert card["feature"] == {"id": feature["id"], "name": "Notes"}
    assert ok(mcp, "set_feature", card_id=card["id"], feature_id=None)["feature"] is None
    assert ok(mcp, "set_feature", card_id=card["id"], feature_id=feature["id"])["feature"]["name"] == "Notes"


def test_another_projects_card_is_no_such_card(mcp):
    project()
    other = project("Other")
    theirs = ok(mcp, "create_card", folder="other", title="Not yours")
    ours = ok(mcp, "create_feature", name="Ours")
    for tool, args in [
        ("get_card", {}),
        ("move_card", {"column": "done"}),
        ("edit_card", {"title": "taken"}),
        ("add_comment", {"body": "hi"}),
        ("set_feature", {"feature_id": ours["id"]}),
        ("set_blocked", {"blocked": True}),
        ("set_due_date", {"due_date": "2027-01-01"}),
    ]:
        assert error(mcp, tool, card_id=theirs["id"], **args) == "no such card in this project", tool
    assert ok(mcp, "list_cards") == []
    assert ok(mcp, "get_card", folder="other", card_id=theirs["id"])["title"] == "Not yours"
    assert sql("SELECT title, column_id FROM board_cards WHERE project_id = %s", (other["id"],)) == [
        {"title": "Not yours", "column_id": "backlog"}]  # fmt: skip


def test_unknown_archived_or_malformed_card_is_no_such_card(mcp):
    project()
    card = ok(mcp, "create_card", title="Old")
    with psycopg.connect(TEST_URL, autocommit=True, row_factory=dict_row) as conn:
        data.archive_card(conn, card["id"])
    for card_id in (card["id"], NOBODY, "not-a-uuid"):
        assert error(mcp, "get_card", card_id=card_id) == "no such card in this project"


def test_another_projects_feature_is_refused(mcp):
    project()
    project("Other")
    theirs = ok(mcp, "create_feature", folder="other", name="Theirs")
    card = ok(mcp, "create_card", title="A")
    assert error(mcp, "set_feature", card_id=card["id"], feature_id=theirs["id"]) == "the feature belongs to another project"
    assert error(mcp, "create_card", title="B", feature_id=theirs["id"]) == "the feature belongs to another project"
    assert error(mcp, "create_card", title="B", feature_id="junk") == "the feature belongs to another project"


def test_bad_input_is_a_clear_tool_error(mcp):
    project()
    card = ok(mcp, "create_card", title="A")
    assert error(mcp, "move_card", card_id=card["id"], column="doing").startswith("unknown column 'doing' — use one of backlog")
    assert error(mcp, "create_card", title="   ") == "the title is empty"
    assert error(mcp, "edit_card", card_id=card["id"], title="") == "the title is empty"
    assert "YYYY-MM-DD" in error(mcp, "set_due_date", card_id=card["id"], due_date="tomorrow")
    assert "YYYY-MM-DD" in error(mcp, "create_card", title="B", due_date="2026-02-30")
    assert error(mcp, "list_cards", column="todo").startswith("unknown column 'todo'")
    assert error(mcp, "add_comment", card_id=card["id"], body=" ") == "the comment is empty"
    # Wrong types and missing arguments: the SDK's validation error, still a tool error.
    assert error(mcp, "set_blocked", card_id=card["id"], blocked={"x": 1})
    assert error(mcp, "move_card", card_id=card["id"])
    assert error(mcp, "archive_card", card_id=card["id"])  # no such tool
    # The session isn't broken: the next call works.
    assert ok(mcp, "get_card", card_id=card["id"])["title"] == "A"


def test_database_down_is_a_tool_error(mcp, monkeypatch):
    project()

    def down(*args, **kwargs):
        raise OperationalError("connection refused")

    monkeypatch.setattr(data, "list_cards", down)
    assert error(mcp, "list_cards") == "the database is unavailable, try again later"


def test_project_archived_while_a_chat_is_open(mcp):
    p = project()
    ok(mcp, "list_cards")
    archive_project(p["id"])
    assert post(mcp, INITIALIZE).status_code == 404


# ---- Live events and logging --------------------------------------------------------------------------------


def test_writes_go_through_the_boards_changed_hook(mcp, monkeypatch):
    """Live events come from data.changed (filled in by 01-server_spec): every MCP write reaches it."""
    p = project()
    seen = []
    real = data.changed
    monkeypatch.setattr(data, "changed", lambda conn, project_id: (seen.append(project_id), real(conn, project_id)))
    card = ok(mcp, "create_card", title="A")
    ok(mcp, "move_card", card_id=card["id"], column="review")
    ok(mcp, "add_comment", card_id=card["id"], body="hi")
    assert [str(s) for s in seen] == [str(p["id"])] * 3


def test_create_and_move_send_a_board_event(mcp, monkeypatch):
    """Listens on the stream's channel. While data.changed is still the contract's stub, it stands in for
    01-server_spec's version (same body), so the test checks the event leaves when the tool's transaction commits."""
    if "Stub" in (data.changed.__doc__ or ""):
        monkeypatch.setattr(data, "changed", lambda conn, project_id: live.notify(conn, live.board_event(project_id)))
    p = project()
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        card = ok(mcp, "create_card", title="A")
        ok(mcp, "move_card", card_id=card["id"], column="review")
        events = [json.loads(n.payload) for n in listener.notifies(timeout=2, stop_after=2) if n.payload.startswith("{")]
    assert events == [{"type": "board", "project": str(p["id"])}] * 2


def test_one_log_line_per_call_with_long_text_cut_and_no_token(mcp, caplog):
    project()  # caplog is set up after the app (fixture order), so logs.setup hasn't removed its handler
    caplog.set_level(logging.INFO, logger="spaternum.mcp")
    card = ok(mcp, "create_card", title="A", description="d" * 1000)
    error(mcp, "move_card", card_id=card["id"], column="nowhere")
    lines = [r.getMessage() for r in caplog.records if r.name == "spaternum.mcp"]
    assert len(lines) == 2, lines
    assert lines[0].startswith("mcp spaternum create_card ") and lines[0].endswith("-> ok")
    assert "d" * 200 + "…" in lines[0] and "d" * 201 not in lines[0]
    assert lines[1].startswith("mcp spaternum move_card ") and "-> error: unknown column 'nowhere'" in lines[1]
    assert CLAUDE not in caplog.text
