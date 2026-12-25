"""planning/specs/projects_spec.md — project rows (track A)."""

import dataclasses
import json
import os
import subprocess
import uuid
from datetime import date

import psycopg
import pytest

from conftest import TEST_URL
from spaternum.projects import files
from spaternum.projects.data import folder_name


@pytest.fixture(autouse=True)
def empty():
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE projects")


@pytest.fixture(autouse=True)
def data_dir(client, tmp_path):
    """Project files go to a temporary DATA_DIR, with the template installed as on start."""
    settings = client.app.state.settings
    client.app.state.settings = dataclasses.replace(settings, data_dir=tmp_path)
    files.install_template(tmp_path)
    yield tmp_path
    client.app.state.settings = settings


def create(client, name, description=""):
    response = client.post("/api/projects", json={"name": name, "description": description})
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize(
    "name, folder",
    [
        ("spaternum", "spaternum"),
        ("Kinodylo Whop!", "kinodylo-whop"),
        ("Tese Ação 2", "tese-acao-2"),
        ("  --IASC--  ", "iasc"),
        ("!!!", ""),
    ],
)
def test_folder_name(name, folder):
    assert folder_name(name) == folder


def test_create_and_list(client):
    project = create(client, "Kinodylo Whop", "Whop app")
    assert project["folder"] == "kinodylo-whop"
    assert project["status"] == "active"
    assert project["client_id"] is None
    assert client.get("/api/projects").json() == [project]
    assert client.get(f"/api/projects/{project['id']}").json() == project


def test_list_is_last_updated_first(client):
    old, new = create(client, "Old"), create(client, "New")
    assert [p["name"] for p in client.get("/api/projects").json()] == ["New", "Old"]
    client.patch(f"/api/projects/{old['id']}", json={"status": "paused"})
    assert [p["name"] for p in client.get("/api/projects").json()] == ["Old", "New"]


def test_create_refuses_blank_name_and_names_without_a_folder(client):
    assert client.post("/api/projects", json={"name": "   "}).status_code == 422
    assert client.post("/api/projects", json={"name": "!!!"}).status_code == 409


def test_create_refuses_a_folder_already_used_even_by_an_archived_project(client):
    project = create(client, "Tese")
    assert client.post("/api/projects", json={"name": "TESE!"}).status_code == 409
    client.post(f"/api/projects/{project['id']}/archive")
    assert client.post("/api/projects", json={"name": "tese"}).status_code == 409


def test_change_only_sends_fields_and_never_moves_the_folder(client):
    project = create(client, "First name", "desc")
    changed = client.patch(f"/api/projects/{project['id']}", json={"name": "Second name"}).json()
    assert changed["name"] == "Second name"
    assert changed["description"] == "desc"
    assert changed["folder"] == "first-name"
    assert changed["updated_at"] > project["updated_at"]
    changed = client.patch(f"/api/projects/{project['id']}", json={"status": "live"}).json()
    assert (changed["name"], changed["status"]) == ("Second name", "live")


def test_change_refuses_unknown_status_blank_name_and_unknown_project(client):
    project = create(client, "P")
    url = f"/api/projects/{project['id']}"
    assert client.patch(url, json={"status": "archived"}).status_code == 422
    assert client.patch(url, json={"name": " "}).status_code == 422
    assert client.patch(f"/api/projects/{uuid.uuid4()}", json={"status": "done"}).status_code == 404


def test_archive_hides_it_and_the_archive_page_restores_it(client):
    project = create(client, "Archived one")
    url = f"/api/projects/{project['id']}"
    assert client.post(f"{url}/archive").json() == {"status": "archived"}
    assert client.get("/api/projects").json() == []
    assert client.get(url).status_code == 404
    assert client.patch(url, json={"status": "done"}).status_code == 404
    assert client.post(f"{url}/archive").status_code == 404

    archived = client.get("/api/archive?type=project").json()
    assert [(i["module"], i["type"], i["id"], i["title"]) for i in archived] == [
        ("projects", "project", project["id"], "Archived one")
    ]
    restore = f"/api/archive/projects/{project['id']}/restore"
    assert client.post(restore).status_code == 200
    assert client.get("/api/archive?type=project").json() == []
    assert client.get(url).json()["status"] == "active"
    assert client.post(restore).status_code == 404


def test_restore_keeps_the_last_status(client):
    project = create(client, "Kept status")
    url = f"/api/projects/{project['id']}"
    client.patch(url, json={"status": "live"})
    client.post(f"{url}/archive")
    client.post(f"/api/archive/projects/{project['id']}/restore")
    assert client.get(url).json()["status"] == "live"


def git(folder, *args):
    return subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True, text=True).stdout


def test_create_makes_a_git_repo_from_the_template(client, data_dir):
    project = create(client, "Tese Ação", "My thesis")
    folder = data_dir / "projects" / "tese-acao"
    claude = (folder / "CLAUDE.md").read_text()
    assert "# Tese Ação" in claude and "My thesis" in claude
    assert f"Created {date.today().isoformat()}" in claude
    assert "{{" not in "".join(p.read_text() for p in folder.rglob("*.md"))
    assert git(folder, "status", "--porcelain") == ""  # everything committed
    assert git(folder, "log", "--format=%s") == "Start Tese Ação from the template\n"
    assert git(folder, "config", "receive.denyCurrentBranch") == "updateInstead\n"
    assert project["folder"] == "tese-acao"


def test_create_adds_mcp_json_with_the_folder_and_no_secrets(client, data_dir):
    """The board's MCP server for Claude Code (02-mcp_spec): the folder filled in, address and token left to the
    PC's environment."""
    create(client, "Tese Ação")
    folder = data_dir / "projects" / "tese-acao"
    text = (folder / ".mcp.json").read_text()
    assert "{{" not in text
    server = json.loads(text)["mcpServers"]["spaternum"]
    assert server == {
        "type": "http",
        "url": "${SPATERNUM_URL}/mcp",
        "headers": {"Authorization": "Bearer ${SPATERNUM_CLAUDE_TOKEN}", "X-Spaternum-Project": "tese-acao"},
    }
    assert ".mcp.json" in git(folder, "ls-files")
    assert not (folder / "planning" / "tasks" / "tasks.md").exists()
    assert "Tasks live on the project's board in Spaternum" in (folder / "CLAUDE.md").read_text()


def test_a_push_updates_the_files_on_the_server(client, data_dir, tmp_path_factory):
    create(client, "Pushed")
    server = data_dir / "projects" / "pushed"
    pc = tmp_path_factory.mktemp("pc") / "pushed"
    subprocess.run(["git", "clone", "--quiet", str(server), str(pc)], check=True)
    (pc / "docs" / "new.md").write_text("from the PC\n")
    git(pc, "add", "--all")
    git(pc, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "new")
    git(pc, "push", "--quiet", "origin", "main")
    assert (server / "docs" / "new.md").read_text() == "from the PC\n"


def test_create_refuses_a_folder_left_on_disk_and_keeps_no_row(client, data_dir):
    (data_dir / "projects" / "leftover").mkdir(parents=True)
    assert client.post("/api/projects", json={"name": "Leftover"}).status_code == 409
    assert client.get("/api/projects").json() == []


def test_tree_lists_files_and_folders_without_git(client):
    project = create(client, "Tree")
    tree = client.get(f"/api/projects/{project['id']}/tree").json()
    paths = [e["path"] for e in tree]
    assert paths == sorted(paths)
    assert {"path": "CLAUDE.md", "kind": "file"} in tree
    assert {"path": "planning/specs", "kind": "folder"} in tree
    assert {"path": "planning/risks/risks.md", "kind": "file"} in tree
    assert not any(p == ".git" or p.startswith(".git/") for p in paths)


def test_file_sends_markdown_and_pdf_with_their_types(client, data_dir):
    project = create(client, "Reader")
    (data_dir / "projects" / "reader" / "docs" / "paper.pdf").write_bytes(b"%PDF-1.4 test")
    url = f"/api/projects/{project['id']}/file"
    md = client.get(url, params={"path": "planning/risks/risks.md"})
    assert md.status_code == 200
    assert md.headers["content-type"].startswith("text/markdown")
    assert "# Risks — Reader" in md.text
    pdf = client.get(url, params={"path": "docs/paper.pdf"})
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content == b"%PDF-1.4 test"


@pytest.mark.parametrize("path", ["../reader2/CLAUDE.md", "../../templates/project/CLAUDE.md", "/etc/passwd", ".git/config", "."])
def test_file_refuses_paths_outside_the_project(client, path):
    project = create(client, "Inside")
    response = client.get(f"/api/projects/{project['id']}/file", params={"path": path})
    assert response.status_code == 400


def test_file_missing_or_a_folder_is_404(client):
    project = create(client, "Missing")
    url = f"/api/projects/{project['id']}/file"
    assert client.get(url, params={"path": "nope.md"}).status_code == 404
    assert client.get(url, params={"path": "planning"}).status_code == 404


def test_a_name_that_is_not_utf8_does_not_block_the_tree(client, data_dir):
    """Found 2026-12-25: one name in an old DOS encoding made the whole project impossible to open."""
    project = create(client, "Tese")
    bad = os.fsencode(data_dir / "projects" / project["folder"]) + b"/Racioc\xa1nio.pdf"
    with open(bad, "wb") as f:
        f.write(b"x")
    response = client.get(f"/api/projects/{project['id']}/tree")
    assert response.status_code == 200
    assert {"path": "Racioc?nio.pdf", "kind": "file"} in response.json()
    assert {"path": "CLAUDE.md", "kind": "file"} in response.json()
    file = client.get(f"/api/projects/{project['id']}/file", params={"path": "Racioc?nio.pdf"})
    assert file.status_code == 404


def test_tree_and_file_need_a_known_project(client):
    unknown = uuid.uuid4()
    assert client.get(f"/api/projects/{unknown}/tree").status_code == 404
    assert client.get(f"/api/projects/{unknown}/file?path=CLAUDE.md").status_code == 404


# --- Import (projects_spec.md, Import) ---


def zip_bytes(entries: dict[str, str]) -> bytes:
    import io
    import zipfile

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        for name, text in entries.items():
            z.writestr(name, text)
    return buffer.getvalue()


def import_(client, name, body, kind="zip", description=""):
    return client.post(
        "/api/projects/import", params={"name": name, "kind": kind, "description": description}, content=body
    )


def test_import_zip_as_is_drops_the_top_folder_and_ignored_files(client, data_dir):
    body = zip_bytes({
        "thesis/README.md": "# Thesis\n",
        "thesis/notes/a.md": "a\n",
        "thesis/.gitignore": "build/\n",
        "thesis/build/out.pdf": "x",
        "thesis/.git/config": "x",
    })
    response = import_(client, "Old Thesis", body, description="from a zip")
    assert response.status_code == 201, response.text
    assert response.json()["folder"] == "old-thesis"
    assert response.json()["description"] == "from a zip"
    folder = data_dir / "projects" / "old-thesis"
    assert (folder / "README.md").read_text() == "# Thesis\n"
    assert not (folder / "CLAUDE.md").exists()  # no template
    assert not (folder / "build").exists()  # ignored: not imported
    assert git(folder, "log", "--format=%s") == "Import Old Thesis\n"
    assert git(folder, "status", "--porcelain") == ""
    assert git(folder, "config", "receive.denyCurrentBranch") == "updateInstead\n"
    assert [e["path"] for e in client.get(f"/api/projects/{response.json()['id']}/tree").json()] == [
        ".gitignore", "README.md", "notes", "notes/a.md",
    ]
    assert list((data_dir / "projects").glob(".import-*")) == []  # the upload is deleted


def test_import_zip_keeps_several_top_entries(client, data_dir):
    assert import_(client, "Loose", zip_bytes({"a.md": "a", "docs/b.md": "b"})).status_code == 201
    assert (data_dir / "projects" / "loose" / "docs" / "b.md").exists()


@pytest.mark.parametrize(
    "body",
    [b"not a zip", zip_bytes({}), zip_bytes({"../evil.md": "x"}), zip_bytes({"/etc/evil.md": "x"})],
)
def test_import_refuses_bad_zips_and_keeps_nothing(client, data_dir, body):
    assert import_(client, "Bad", body).status_code == 400
    assert client.get("/api/projects").json() == []
    assert not (data_dir / "projects" / "bad").exists()


def test_import_bundle_keeps_the_history(client, data_dir, tmp_path_factory):
    pc = tmp_path_factory.mktemp("pc")
    git(pc, "init", "--quiet", "--initial-branch=dev")
    for n in ("one", "two"):
        (pc / f"{n}.md").write_text(n)
        git(pc, "add", "--all")
        git(pc, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", n)
    bundle = pc.parent / "pc.bundle"
    git(pc, "bundle", "create", "--quiet", str(bundle), "HEAD")
    response = import_(client, "Spaternum", bundle.read_bytes(), kind="bundle")
    assert response.status_code == 201, response.text
    folder = data_dir / "projects" / "spaternum"
    assert git(folder, "log", "--format=%s") == "two\none\n"
    assert git(folder, "branch", "--show-current") == "main\n"
    assert git(folder, "status", "--porcelain") == ""
    assert (folder / "two.md").read_text() == "two"


def test_import_refuses_a_bad_bundle_a_taken_folder_and_a_blank_name(client, data_dir):
    assert import_(client, "Bad", b"nope", kind="bundle").status_code == 400
    assert not (data_dir / "projects" / "bad").exists()
    create(client, "Taken")
    assert import_(client, "Taken", zip_bytes({"a.md": "a"})).status_code == 409
    assert import_(client, "  ", zip_bytes({"a.md": "a"})).status_code == 422
    assert import_(client, "X", zip_bytes({"a.md": "a"}), kind="tar").status_code == 422
    assert [p["name"] for p in client.get("/api/projects").json()] == ["Taken"]


def test_chat_links(client):
    from spaternum.projects import routes

    routes.chat_reports.update(at=None, chats=[], start={})
    site = create(client, "site")
    other = create(client, "other")
    assert client.get(f"/api/projects/{site['id']}/chats").json() == {"reported_at": None, "chats": []}

    reports = [
        {"folder": "site", "session": "spaternum-site_10", "remote": "session_01C"},
        {"folder": "site", "session": "spaternum-site", "remote": "session_01A"},
        {"folder": "site", "session": "spaternum-site_2", "remote": "session_01B"},
        {"folder": "other", "session": "spaternum-other", "remote": "session_01D"},
    ]
    assert client.put("/api/projects/chats", json={"chats": reports}).json() == {"status": "reported", "start": [], "start_main": False}
    got = client.get(f"/api/projects/{site['id']}/chats").json()
    assert got["reported_at"] is not None
    assert [c["remote"] for c in got["chats"]] == ["session_01A", "session_01B", "session_01C"]
    assert got["chats"][0] == {"session": "spaternum-site", "remote": "session_01A"}

    # each report replaces the last: the chats that ended are gone
    assert client.put("/api/projects/chats", json={"chats": reports[3:]}).status_code == 200
    assert client.get(f"/api/projects/{site['id']}/chats").json()["chats"] == []
    assert len(client.get(f"/api/projects/{other['id']}/chats").json()["chats"]) == 1

    # only Remote Control ids and chat names, nothing that opens elsewhere
    for bad in [
        {"folder": "site", "session": "spaternum-site", "remote": "https://evil.example"},
        {"folder": "site", "session": "work", "remote": "session_01A"},
        {"folder": "../x", "session": "spaternum-site", "remote": "session_01A"},
    ]:
        assert client.put("/api/projects/chats", json={"chats": [bad]}).status_code == 422
    assert client.get(f"/api/projects/{uuid.uuid4()}/chats").status_code == 404


def report_events(client, chats: list[dict]) -> list[dict]:
    """PUT a chat report and return the chats events it sent on the sync channel."""
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        assert client.put("/api/projects/chats", json={"chats": chats}).status_code == 200
        payloads = [n.payload for n in listener.notifies(timeout=0.5)]
    return sorted((json.loads(p) for p in payloads if p.startswith("{") and json.loads(p)["type"] == "chats"), key=lambda e: e["project"])


def test_a_changed_chat_report_notifies_its_projects(client):
    from spaternum.projects import routes

    routes.chat_reports.update(at=None, chats=[], start={})
    site = create(client, "site")
    other = create(client, "other")
    a = {"folder": "site", "session": "spaternum-site", "remote": "session_01A"}
    b = {"folder": "other", "session": "spaternum-other", "remote": "session_01B"}
    ghost = {"folder": "gone", "session": "spaternum-gone", "remote": "session_01G"}  # no such project

    def event(project):
        return {"type": "chats", "project": project["id"]}

    # the first report: every folder in it is new
    assert report_events(client, [a, b, ghost]) == sorted([event(site), event(other)], key=lambda e: e["project"])
    # the same again, in another order: nothing
    assert report_events(client, [b, ghost, a]) == []
    # a chat added in site
    a2 = {"folder": "site", "session": "spaternum-site_2", "remote": "session_01C"}
    assert report_events(client, [a, a2, b]) == [event(site)]
    # the same chat with another Remote Control session
    assert report_events(client, [a, {**a2, "remote": "session_01D"}, b]) == [event(site)]
    # a chat ended in other
    assert report_events(client, [a, {**a2, "remote": "session_01D"}]) == [event(other)]


def test_edit_a_file(client, data_dir):
    project = create(client, "site")
    url = f"/api/projects/{project['id']}/file"
    got = client.get(url, params={"path": "CLAUDE.md"})
    base = got.headers["x-version"]
    assert got.headers["cache-control"] == "no-store"  # never a cached copy: another device may have saved it

    saved = client.put(url, params={"path": "CLAUDE.md", "base": base}, content="# changed\n".encode())
    assert saved.status_code == 200, saved.text
    assert client.get(url, params={"path": "CLAUDE.md"}).text == "# changed\n"
    assert saved.json()["version"] == client.get(url, params={"path": "CLAUDE.md"}).headers["x-version"]
    repo = data_dir / "projects" / "site"
    log = subprocess.run(["git", "log", "-1", "--format=%s"], cwd=repo, capture_output=True, text=True).stdout
    assert log.strip() == "Edit CLAUDE.md"
    assert subprocess.run(["git", "status", "--porcelain"], cwd=repo, capture_output=True, text=True).stdout == ""

    # saved from an older version: refused, nothing written
    stale = client.put(url, params={"path": "CLAUDE.md", "base": base}, content=b"lost")
    assert stale.status_code == 409
    assert client.get(url, params={"path": "CLAUDE.md"}).text == "# changed\n"

    assert client.put(url, params={"path": "nope.md", "base": base}, content=b"x").status_code == 404
    assert client.put(url, params={"path": "../x", "base": base}, content=b"x").status_code == 400
    assert client.put(url, params={"path": ".git/config", "base": base}, content=b"x").status_code == 400
def test_phone_asks_for_a_new_chat(client):
    from spaternum.projects import routes

    routes.chat_reports.update(at=None, chats=[], start={})
    site = create(client, "site")
    assert client.post(f"/api/projects/{site['id']}/chats/new").json() == {"status": "asked"}
    assert client.post(f"/api/projects/{site['id']}/chats/new").status_code == 200  # twice is still one
    # the PC's next report gets it, once
    assert client.put("/api/projects/chats", json={"chats": []}).json()["start"] == [{"folder": "site", "name": "site"}]
    assert client.put("/api/projects/chats", json={"chats": []}).json()["start"] == []
    assert client.post(f"/api/projects/{uuid.uuid4()}/chats/new").status_code == 404
