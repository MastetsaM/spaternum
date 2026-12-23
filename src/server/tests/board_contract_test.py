"""The board's contract: routes and shapes, errors, archive hooks, the Claude token setting and the /mcp mount
(planning/specs/agile-dashboard/00-contract_spec.md). The rules (durations, order, events) are tested by
board_test.py (01-server_spec) and MCP by board_mcp_test.py (02-mcp_spec)."""

import dataclasses
import os
import sys
from contextlib import asynccontextmanager

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from conftest import TEST_URL
from spaternum import config
from spaternum.board import mcp as board_mcp
from spaternum.projects import data as projects_data

NOBODY = "00000000-0000-0000-0000-000000000000"
CARD_KEYS = {
    "id", "project_id", "project_name", "title", "description", "column", "blocked", "blocked_reason", "due_date",
    "feature_id", "comment_count", "step_days", "total_days", "created_at", "updated_at",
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
        return str(projects_data.create(conn, name, "")["id"])


def archive_project(id):
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        assert projects_data.archive(conn, id)


def card(client, project_id, **fields):
    response = client.post(f"/api/board/projects/{project_id}/cards", json={"title": "Fix login", **fields})
    assert response.status_code == 201, response.text
    return response.json()


def feature(client, project_id, name="Notes", spec_path=None):
    response = client.post(f"/api/board/projects/{project_id}/features", json={"name": name, "spec_path": spec_path})
    assert response.status_code == 201, response.text
    return response.json()


def moves(card_id):
    return sql("SELECT from_column, to_column FROM board_moves WHERE card_id = %s ORDER BY id", (card_id,))


# ---- Happy paths: every route answers its shape -------------------------------------------------------------


def test_create_card_answers_the_card_and_records_its_creation(client):
    p = project()
    c = card(client, p, title="  Fix login  ", description="**now**", due_date="2026-12-30")
    assert set(c) == CARD_KEYS
    assert (c["title"], c["description"], c["column"], c["project_name"]) == ("Fix login", "**now**", "backlog", "Spaternum")
    assert (c["blocked"], c["blocked_reason"], c["due_date"], c["feature_id"]) == (False, "", "2026-12-30", None)
    assert (c["comment_count"], c["step_days"], c["total_days"]) == (0, 0, 0)
    assert moves(c["id"]) == [{"from_column": None, "to_column": "backlog"}]


def test_card_can_be_created_in_any_column(client):
    c = card(client, project(), column="review", blocked=True, blocked_reason="waiting")
    assert (c["column"], c["blocked"], c["blocked_reason"]) == ("review", True, "waiting")
    assert moves(c["id"]) == [{"from_column": None, "to_column": "review"}]


def test_list_one_projects_cards_only(client):
    p, other = project(), project("Other")
    a, b = card(client, p, title="A"), card(client, p, title="B")
    card(client, other, title="Not mine")
    listed = client.get(f"/api/board/projects/{p}/cards").json()
    assert [c["id"] for c in listed] == [a["id"], b["id"]]
    assert set(listed[0]) == CARD_KEYS


def test_list_filters_by_feature(client):
    p = project()
    f = feature(client, p)
    with_f = card(client, p, feature_id=f["id"])
    card(client, p, title="no feature")
    listed = client.get(f"/api/board/projects/{p}/cards?feature={f['id']}").json()
    assert [c["id"] for c in listed] == [with_f["id"]]


def test_all_boards_lists_every_active_project_with_its_name(client):
    p, other, gone = project(), project("Other"), project("Gone")
    card(client, p, title="A")
    card(client, other, title="B")
    card(client, gone, title="C")
    archive_project(gone)
    listed = client.get("/api/board/cards").json()
    assert sorted((c["title"], c["project_name"]) for c in listed) == [("A", "Spaternum"), ("B", "Other")]
    assert [c["title"] for c in client.get(f"/api/board/cards?project={other}").json()] == ["B"]
    assert client.get(f"/api/board/cards?project={gone}").json() == []
    assert client.get(f"/api/board/cards?project={NOBODY}").json() == []


def test_all_boards_filters_by_feature(client):
    p = project()
    f = feature(client, p)
    card(client, p, title="With", feature_id=f["id"])
    card(client, p, title="Without")
    assert [c["title"] for c in client.get(f"/api/board/cards?feature={f['id']}").json()] == ["With"]


def test_get_card_with_its_comments_oldest_first(client):
    c = card(client, project())
    first = client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "first"}).json()
    client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "second"})
    detail = client.get(f"/api/board/cards/{c['id']}").json()
    assert set(detail) == CARD_KEYS | {"comments"}
    assert detail["comment_count"] == 2
    assert [m["body"] for m in detail["comments"]] == ["first", "second"]
    assert set(first) == {"id", "card_id", "body", "created_at", "updated_at", "edited_at"}
    assert first["edited_at"] is None


def test_patch_changes_only_the_fields_sent(client):
    p = project()
    f = feature(client, p)
    c = card(client, p, description="keep", due_date="2026-12-30", feature_id=f["id"])
    changed = client.patch(f"/api/board/cards/{c['id']}", json={"title": "New"}).json()
    assert (changed["title"], changed["description"], changed["due_date"], changed["feature_id"]) == ("New", "keep", "2026-12-30", f["id"])
    assert changed["updated_at"] > c["updated_at"]
    cleared = client.patch(f"/api/board/cards/{c['id']}", json={"due_date": None, "feature_id": None}).json()
    assert (cleared["due_date"], cleared["feature_id"], cleared["title"]) == (None, None, "New")
    blocked = client.patch(f"/api/board/cards/{c['id']}", json={"blocked": True, "blocked_reason": "API down"}).json()
    assert (blocked["blocked"], blocked["blocked_reason"]) == (True, "API down")


def test_patch_with_no_fields_changes_nothing(client):
    c = card(client, project())
    same = client.patch(f"/api/board/cards/{c['id']}", json={}).json()
    assert same == c


def test_move_records_history_and_same_column_does_nothing(client):
    c = card(client, project())
    moved = client.post(f"/api/board/cards/{c['id']}/move", json={"column": "in_progress"}).json()
    assert moved["column"] == "in_progress"
    again = client.post(f"/api/board/cards/{c['id']}/move", json={"column": "in_progress"})
    assert again.status_code == 200
    assert again.json()["updated_at"] == moved["updated_at"]
    assert moves(c["id"]) == [
        {"from_column": None, "to_column": "backlog"},
        {"from_column": "backlog", "to_column": "in_progress"},
    ]


def test_archive_takes_the_card_off_the_board(client):
    p = project()
    c = card(client, p)
    assert client.post(f"/api/board/cards/{c['id']}/archive").json() == {"status": "archived"}
    assert client.get(f"/api/board/projects/{p}/cards").json() == []
    assert client.get(f"/api/board/cards/{c['id']}").status_code == 404
    assert client.post(f"/api/board/cards/{c['id']}/archive").status_code == 404  # already archived
    assert sql("SELECT count(*) AS n FROM board_cards")[0]["n"] == 1  # nothing deleted


def test_edit_comment_marks_it_edited_only_when_the_body_changes(client):
    c = card(client, project())
    m = client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "typo"}).json()
    same = client.patch(f"/api/board/comments/{m['id']}", json={"body": "typo"}).json()
    assert same["edited_at"] is None
    edited = client.patch(f"/api/board/comments/{m['id']}", json={"body": "fixed"}).json()
    assert (edited["body"], edited["edited_at"] is not None) == ("fixed", True)


def test_features_listed_by_name_created_and_changed(client):
    p = project()
    notes = feature(client, p, "notes", "planning/specs/notes_spec.md")
    feature(client, p, "Calendar")
    assert set(notes) == {"id", "project_id", "name", "spec_path", "created_at", "updated_at"}
    assert [f["name"] for f in client.get(f"/api/board/projects/{p}/features").json()] == ["Calendar", "notes"]
    renamed = client.patch(f"/api/board/features/{notes['id']}", json={"name": "Notes"}).json()
    assert (renamed["name"], renamed["spec_path"]) == ("Notes", "planning/specs/notes_spec.md")  # its own name, new case
    cleared = client.patch(f"/api/board/features/{notes['id']}", json={"spec_path": None}).json()
    assert cleared["spec_path"] is None
    assert feature(client, p, "Spec-less", spec_path="  ")["spec_path"] is None


def test_openapi_shows_every_board_route(client):
    paths = client.get("/openapi.json").json()["paths"]
    assert {
        "/api/board/projects/{project_id}/cards", "/api/board/cards", "/api/board/cards/{id}",
        "/api/board/cards/{id}/move", "/api/board/cards/{id}/archive", "/api/board/cards/{id}/comments",
        "/api/board/comments/{id}", "/api/board/projects/{project_id}/features", "/api/board/features/{id}",
    } <= set(paths)  # fmt: skip
    assert "/mcp" not in paths


# ---- 404 ----------------------------------------------------------------------------------------------------


def test_unknown_project_is_404(client):
    for method, path, body in [
        ("get", f"/api/board/projects/{NOBODY}/cards", None),
        ("post", f"/api/board/projects/{NOBODY}/cards", {"title": "x"}),
        ("get", f"/api/board/projects/{NOBODY}/features", None),
        ("post", f"/api/board/projects/{NOBODY}/features", {"name": "x"}),
    ]:
        response = client.request(method, path, json=body)
        assert (response.status_code, response.json()) == (404, {"detail": "no such project"}), path


def test_archived_project_hides_its_board(client):
    p = project()
    c = card(client, p)
    f = feature(client, p)
    m = client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "hi"}).json()
    archive_project(p)
    assert client.get(f"/api/board/projects/{p}/cards").status_code == 404
    assert client.post(f"/api/board/projects/{p}/cards", json={"title": "x"}).status_code == 404
    assert client.get(f"/api/board/projects/{p}/features").status_code == 404
    for method, path, body in [
        ("get", f"/api/board/cards/{c['id']}", None),
        ("patch", f"/api/board/cards/{c['id']}", {"title": "x"}),
        ("post", f"/api/board/cards/{c['id']}/move", {"column": "done"}),
        ("post", f"/api/board/cards/{c['id']}/archive", None),
        ("post", f"/api/board/cards/{c['id']}/comments", {"body": "x"}),
        ("patch", f"/api/board/comments/{m['id']}", {"body": "x"}),
        ("patch", f"/api/board/features/{f['id']}", {"name": "x"}),
    ]:
        assert client.request(method, path, json=body).status_code == 404, path


def test_unknown_or_archived_card_is_404(client):
    archived = card(client, project())
    m = client.post(f"/api/board/cards/{archived['id']}/comments", json={"body": "hi"}).json()
    client.post(f"/api/board/cards/{archived['id']}/archive")
    for id in (NOBODY, archived["id"]):
        for method, path, body in [
            ("get", f"/api/board/cards/{id}", None),
            ("patch", f"/api/board/cards/{id}", {"title": "x"}),
            ("post", f"/api/board/cards/{id}/move", {"column": "done"}),
            ("post", f"/api/board/cards/{id}/archive", None),
            ("post", f"/api/board/cards/{id}/comments", {"body": "x"}),
        ]:
            response = client.request(method, path, json=body)
            assert (response.status_code, response.json()) == (404, {"detail": "no such card"}), (method, path)
    assert client.patch(f"/api/board/comments/{m['id']}", json={"body": "x"}).status_code == 404  # its card archived
    response = client.patch(f"/api/board/comments/{NOBODY}", json={"body": "x"})
    assert (response.status_code, response.json()) == (404, {"detail": "no such comment"})
    response = client.patch(f"/api/board/features/{NOBODY}", json={"name": "x"})
    assert (response.status_code, response.json()) == (404, {"detail": "no such feature"})


# ---- 409 and 422 --------------------------------------------------------------------------------------------


def test_feature_name_is_unique_per_project_case_ignored(client):
    p, other = project(), project("Other")
    notes = feature(client, p, "Notes")
    response = client.post(f"/api/board/projects/{p}/features", json={"name": " notes "})
    assert (response.status_code, response.json()) == (409, {"detail": "a feature named 'notes' already exists"})
    feature(client, other, "Notes")  # another project: fine
    calendar = feature(client, p, "Calendar")
    assert client.patch(f"/api/board/features/{calendar['id']}", json={"name": "NOTES"}).status_code == 409
    assert client.patch(f"/api/board/features/{notes['id']}", json={"name": "Notes"}).status_code == 200


@pytest.mark.parametrize(
    "body",
    [
        {"title": ""},
        {"title": "   "},
        {},
        {"title": "x", "column": "doing"},
        {"title": "x", "due_date": "2026-12-30T10:00:00"},
        {"title": "x", "due_date": "2026-12-30T00:00:00"},
        {"title": "x", "due_date": 1798675200},
        {"title": "x", "due_date": "tomorrow"},
        {"title": "x", "feature_id": "not-a-uuid"},
        {"title": "x", "blocked": "maybe"},
    ],
)
def test_bad_new_card_is_422(client, body):
    p = project()
    assert client.post(f"/api/board/projects/{p}/cards", json=body).status_code == 422
    assert sql("SELECT count(*) AS n FROM board_cards")[0]["n"] == 0


@pytest.mark.parametrize(
    "body",
    [{"title": ""}, {"title": None}, {"description": None}, {"blocked": None}, {"blocked_reason": None},
     {"due_date": "2026-12-30T10:00:00"}, {"feature_id": 5}],
)  # fmt: skip
def test_bad_card_change_is_422(client, body):
    c = card(client, project())
    assert client.patch(f"/api/board/cards/{c['id']}", json=body).status_code == 422


def test_feature_of_another_project_or_unknown_is_422(client):
    p, other = project(), project("Other")
    theirs = feature(client, other)
    for feature_id in (theirs["id"], NOBODY):
        response = client.post(f"/api/board/projects/{p}/cards", json={"title": "x", "feature_id": feature_id})
        assert (response.status_code, response.json()) == (422, {"detail": "the feature belongs to another project"})
    c = card(client, p)
    assert client.patch(f"/api/board/cards/{c['id']}", json={"feature_id": theirs["id"]}).status_code == 422


def test_unknown_column_on_move_is_422(client):
    c = card(client, project())
    for body in ({"column": "doing"}, {"column": "Done"}, {}):
        assert client.post(f"/api/board/cards/{c['id']}/move", json=body).status_code == 422
    assert len(moves(c["id"])) == 1


def test_blank_comment_or_feature_name_is_422(client):
    p = project()
    c = card(client, p)
    assert client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "  "}).status_code == 422
    m = client.post(f"/api/board/cards/{c['id']}/comments", json={"body": "ok"}).json()
    assert client.patch(f"/api/board/comments/{m['id']}", json={"body": ""}).status_code == 422
    assert client.post(f"/api/board/projects/{p}/features", json={"name": " "}).status_code == 422
    f = feature(client, p)
    assert client.patch(f"/api/board/features/{f['id']}", json={"name": None}).status_code == 422


def test_bad_ids_in_the_address_are_422(client):
    assert client.get("/api/board/cards/not-a-uuid").status_code == 422
    assert client.get("/api/board/projects/nope/cards").status_code == 422
    assert client.get("/api/board/cards?project=nope").status_code == 422


# ---- Token --------------------------------------------------------------------------------------------------


def test_board_routes_need_the_token(client):
    p = project()
    for method, path in [
        ("get", f"/api/board/projects/{p}/cards"),
        ("get", "/api/board/cards"),
        ("post", f"/api/board/projects/{p}/cards"),
        ("get", f"/api/board/cards/{NOBODY}"),
        ("post", f"/api/board/cards/{NOBODY}/move"),
        ("patch", f"/api/board/comments/{NOBODY}"),
        ("get", f"/api/board/projects/{p}/features"),
        ("patch", f"/api/board/features/{NOBODY}"),
    ]:
        assert client.request(method, path, headers={"Authorization": ""}).status_code == 401, path


def test_claude_token_never_opens_the_api(client):
    client.app.state.settings = dataclasses.replace(client.app.state.settings, claude_token="claude-secret")
    response = client.get("/api/board/cards", headers={"Authorization": "Bearer claude-secret"})
    assert response.status_code == 401


# ---- Archive page -------------------------------------------------------------------------------------------


def test_archive_page_lists_a_card_with_its_project_and_restores_it(client):
    p = project("Kinodylo Whop")
    c = card(client, p, column="review")
    client.post(f"/api/board/cards/{c['id']}/archive")
    items = client.get("/api/archive?type=card").json()
    assert [(i["module"], i["type"], i["id"], i["title"], i["items"]) for i in items] == [
        ("board", "card", c["id"], "Fix login (Kinodylo Whop)", 0)
    ]
    assert client.post(f"/api/archive/board/{c['id']}/restore").json() == {"status": "restored"}
    back = client.get(f"/api/board/cards/{c['id']}").json()
    assert back["column"] == "review"
    assert client.get("/api/archive?type=card").json() == []
    assert client.post(f"/api/archive/board/{c['id']}/restore").status_code == 404


def test_archive_page_leaves_out_cards_of_an_archived_project(client):
    p = project()
    c = card(client, p)
    client.post(f"/api/board/cards/{c['id']}/archive")
    archive_project(p)
    assert client.get("/api/archive?type=card").json() == []


def test_restoring_a_project_brings_its_cards_back_unchanged(client):
    p = project()
    c = card(client, p)
    archive_project(p)
    client.post(f"/api/archive/projects/{p}/restore")
    assert client.get(f"/api/board/projects/{p}/cards").json() == [c]


# ---- Claude token setting -----------------------------------------------------------------------------------


def test_claude_access_is_off_when_empty_or_equal_to_the_api_token(monkeypatch):
    monkeypatch.delenv("CLAUDE_TOKEN", raising=False)
    assert config.load().claude_access is False
    monkeypatch.setenv("CLAUDE_TOKEN", os.environ["API_TOKEN"])
    assert config.load().claude_access is False
    monkeypatch.setenv("CLAUDE_TOKEN", "  ")
    assert config.load().claude_access is False
    monkeypatch.setenv("CLAUDE_TOKEN", "a-different-token")
    assert config.load().claude_access is True


def test_claude_token_equal_to_api_token_logs_a_warning(monkeypatch, capsys):
    monkeypatch.setenv("CLAUDE_TOKEN", os.environ["API_TOKEN"])
    from spaternum.main import create_app

    with TestClient(create_app()):
        pass
    assert "CLAUDE_TOKEN must differ from API_TOKEN; Claude access is off" in capsys.readouterr().out  # logs: stdout


# ---- /mcp ---------------------------------------------------------------------------------------------------


def test_mcp_answers_without_a_redirect(client):
    """The placeholder's answer is gone (02-mcp_spec built board/mcp.py): with no CLAUDE_TOKEN, both addresses
    answer the switch-off, not a redirect. The rest of /mcp is in board_mcp_test.py."""
    for path in ("/mcp", "/mcp/"):
        response = client.post(path, headers={"Authorization": ""}, json={}, follow_redirects=False)
        assert (response.status_code, response.json()) == (403, {"detail": "Claude access is off"}), path
        assert client.get(path, follow_redirects=False).status_code == 403


def test_server_starts_without_mcp_when_the_package_is_broken(monkeypatch, capsys):
    import spaternum.board

    monkeypatch.setitem(sys.modules, "spaternum.board.mcp", None)  # makes the import raise ImportError
    monkeypatch.delattr(spaternum.board, "mcp")
    from spaternum.main import create_app

    with TestClient(create_app(), headers={"Authorization": f"Bearer {os.environ['API_TOKEN']}"}) as c:
        assert c.post("/mcp", json={}).json() == {"detail": "Not Found"}
        assert c.get("/api/board/cards").status_code == 200
    assert "Claude access (/mcp) is unavailable" in capsys.readouterr().out


ACCEPT = {"Accept": "application/json, text/event-stream"}
INITIALIZE = {
    "jsonrpc": "2.0", "id": 1, "method": "initialize",
    "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}},
}  # fmt: skip


def sdk_app(transport_security):
    """A real MCP 2.4.0 server built the way 02-mcp_spec will: stateless, JSON answers, dispatching to the session
    manager whatever the path."""
    from mcp.server.mcpserver import MCPServer

    def make(state):
        server = MCPServer("spaternum-test")

        @server.tool()
        def ping() -> str:
            """Answers pong."""
            return "pong"

        server.streamable_http_app(stateless_http=True, json_response=True, transport_security=transport_security)

        async def asgi(scope, receive, send):
            await server.session_manager.handle_request(scope, receive, send)

        asgi.server = server
        return asgi

    @asynccontextmanager
    async def lifespan(mcp_app):
        async with mcp_app.server.session_manager.run():
            yield

    return make, lifespan


@pytest.mark.parametrize("path", ["/mcp", "/mcp/"])
def test_real_sdk_answers_on_mcp_with_a_tailscale_host_and_no_redirect(monkeypatch, path):
    """Settles two risks (00-contract_spec.md, MCP package and mount): POST /mcp isn't redirected to /mcp/, and the
    SDK's DNS-rebinding check doesn't refuse the Pi's Tailscale name."""
    make, lifespan = sdk_app(board_mcp.TRANSPORT_SECURITY)
    monkeypatch.setattr(board_mcp, "app", make)
    monkeypatch.setattr(board_mcp, "lifespan", lifespan)
    from spaternum.main import create_app

    headers = {**ACCEPT, "Host": "raspberrypi.example.ts.net", "Origin": "https://raspberrypi.example.ts.net"}
    with TestClient(create_app()) as c:
        init = c.post(path, headers=headers, json=INITIALIZE, follow_redirects=False)
        assert init.status_code == 200, init.text
        assert init.json()["result"]["serverInfo"]["name"] == "spaternum-test"
        call = {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "ping", "arguments": {}}}
        answer = c.post(path, headers={**headers, "mcp-protocol-version": "2025-06-18"}, json=call, follow_redirects=False)
        assert answer.json()["result"]["content"][0]["text"] == "pong"


def test_sdk_default_host_check_would_refuse_the_tailscale_name(monkeypatch):
    """Why TRANSPORT_SECURITY is passed: without it the SDK (bound to 127.0.0.1) answers 421 to the Pi's name."""
    make, lifespan = sdk_app(None)
    monkeypatch.setattr(board_mcp, "app", make)
    monkeypatch.setattr(board_mcp, "lifespan", lifespan)
    from spaternum.main import create_app

    with TestClient(create_app()) as c:
        response = c.post("/mcp", headers={**ACCEPT, "Host": "raspberrypi.example.ts.net"}, json=INITIALIZE)
        assert response.status_code == 421


def test_mcp_package_has_the_api_the_board_relies_on():
    from importlib.metadata import version

    from mcp.server.mcpserver import MCPServer
    from mcp.server.transport_security import TransportSecuritySettings

    assert version("mcp") == "2.4.0"
    server = MCPServer("x")
    assert callable(server.tool) and callable(server.streamable_http_app)
    assert isinstance(board_mcp.TRANSPORT_SECURITY, TransportSecuritySettings)
    assert board_mcp.TRANSPORT_SECURITY.enable_dns_rebinding_protection is False
