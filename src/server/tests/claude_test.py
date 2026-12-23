"""Claude access from Settings (settings_spec.md, Claude access): the server's own token and switch."""

import dataclasses
import json
import logging
import os

import pytest
from fastapi.testclient import TestClient

API = os.environ["API_TOKEN"]


@pytest.fixture
def client(app, db, tmp_path):
    app.state.settings = dataclasses.replace(app.state.settings, claude_token="", data_dir=tmp_path)
    with TestClient(app, headers={"Authorization": f"Bearer {API}"}) as c:
        yield c


def mcp(client, token):
    """Past auth, /mcp answers 400 (no project header); refused, 401 or 403."""
    return client.post("/mcp", headers={"Authorization": f"Bearer {token}"}, json={}).status_code


def test_off_at_first_then_on_with_a_token_that_opens_mcp_only(client):
    assert client.get("/api/claude").json() == {"on": False, "token": "", "from_env": False}
    assert mcp(client, "anything") == 403
    body = client.put("/api/claude", json={"on": True}).json()
    token = body["token"]
    assert body["on"] and len(token) == 64 and not body["from_env"]
    assert mcp(client, token) == 400
    assert mcp(client, API) == 401
    assert client.get("/api/claude", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    assert client.put("/api/claude", json={"on": False}).json()["token"] == ""
    assert mcp(client, token) == 403


def test_new_token_replaces_the_old_without_a_restart(client):
    old = client.put("/api/claude", json={"on": True}).json()["token"]
    new = client.post("/api/claude/new-token").json()["token"]
    assert new != old
    assert (mcp(client, old), mcp(client, new)) == (401, 400)


def test_the_switch_and_token_survive_a_restart(client, app, tmp_path):
    token = client.put("/api/claude", json={"on": True}).json()["token"]
    assert oct((tmp_path / "claude-access.json").stat().st_mode & 0o777) == "0o600"
    from spaternum import claude  # a restarted server reads only the file

    assert claude.current(app.state.settings) == claude.Access(True, token, False)
    assert json.loads((tmp_path / "claude-access.json").read_text()) == {"on": True, "token": token}


@pytest.mark.parametrize("content", ["{not json", "[]", '{"on": true, "token": 5}'])
def test_a_broken_file_is_access_off_never_a_500(client, tmp_path, content):
    (tmp_path / "claude-access.json").write_text(content)
    assert client.get("/api/claude").json()["on"] is False
    assert mcp(client, "x") == 403
    assert client.put("/api/claude", json={"on": True}).json()["on"] is True


def test_token_from_the_environment_wins_and_cant_be_changed_here(client, app):
    app.state.settings = dataclasses.replace(app.state.settings, claude_token="e" * 40)
    assert client.get("/api/claude").json() == {"on": True, "token": "e" * 40, "from_env": True}
    assert client.put("/api/claude", json={"on": False}).status_code == 409
    assert client.post("/api/claude/new-token").status_code == 409
    assert mcp(client, "e" * 40) == 400


def test_needs_the_api_token(app, db, tmp_path):
    with TestClient(app) as c:
        assert c.get("/api/claude").status_code == 401


def test_the_token_never_reaches_the_log(client, caplog):
    caplog.set_level(logging.DEBUG)
    token = client.put("/api/claude", json={"on": True}).json()["token"]
    token2 = client.post("/api/claude/new-token").json()["token"]
    assert token not in caplog.text and token2 not in caplog.text


def test_saving_fails_cleanly_when_the_folder_cant_be_written(client, tmp_path):
    tmp_path.chmod(0o500)
    try:
        response = client.put("/api/claude", json={"on": True})
        assert response.status_code == 503
    finally:
        tmp_path.chmod(0o700)
