"""planning/specs/ai-menu/01-server_spec.md — the /api/ai route bodies: the library's files, new agents and skills,
and the main chats. Every test works on a temporary DATA_DIR with its own ai/ repo."""

import dataclasses
import json
import os
import subprocess
import threading

import psycopg
import pytest
from psycopg_pool import ConnectionPool

from conftest import TEST_URL
from spaternum.projects import files, library, routes

NO_LIBRARY = "The AI library isn't set up on the server (files/ai/)."
RULE = "Use lowercase letters, digits and -, up to 64 characters, not starting or ending with -."


def git(folder, *args):
    return subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True, text=True).stdout.strip()


def make_library(root):
    """An ai/ repo as the spec's test setup: shared.md, agents/, skills/x/SKILL.md, one commit."""
    (root / "agents").mkdir(parents=True)
    (root / "agents" / "reviewer.md").write_text("---\nname: reviewer\n---\n")
    (root / "skills" / "x").mkdir(parents=True)
    (root / "skills" / "x" / "SKILL.md").write_text("# x\n")
    (root / "shared.md").write_text("shared\n")
    git(root, "init", "-q", "--initial-branch=main")
    git(root, "config", "receive.denyCurrentBranch", "updateInstead")
    git(root, "add", "--all")
    git(root, *files.AUTHOR, "commit", "-qm", "start")
    return root


@pytest.fixture(autouse=True)
def fresh_reports():
    routes.chat_reports.update(at=None, chats=[], start={}, main=[], start_main=False)
    yield
    routes.chat_reports.update(at=None, chats=[], start={}, main=[], start_main=False)


@pytest.fixture
def data_dir(client, tmp_path):
    settings = client.app.state.settings
    client.app.state.settings = dataclasses.replace(settings, data_dir=tmp_path)
    files.install_template(tmp_path)
    yield tmp_path
    client.app.state.settings = settings


@pytest.fixture
def lib(data_dir):
    return make_library(files.ai_dir(data_dir))


@pytest.fixture
def db_down(client):
    """The app's pool swapped for a closed one: every database call fails as with Postgres down."""
    closed = ConnectionPool(TEST_URL, open=False)
    real = client.app.state.pool
    client.app.state.pool = closed
    yield
    client.app.state.pool = real


def commits(root):
    return git(root, "log", "--format=%s").splitlines()


# --- pure rules -------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("name", ["a", "my-agent", "a1", "0", "x" * 64, "  padded  ", "a-b-c", "9-9"])
def test_good_names(name):
    assert library.check_name(name) == name.strip()


def test_good_names_trimmed_as_the_page_trims():
    assert library.check_name("\ufeff a\u3000\t") == "a"


@pytest.mark.parametrize("name", ["\x1ca", "a\x1f", "\x85a", "\x1e\x1d"])
def test_control_characters_python_would_strip_are_refused(name):
    """R5: str.strip() would remove these and accept the name; the page's trim() keeps them and refuses it."""
    with pytest.raises(library.BadName):
        library.check_name(name)


@pytest.mark.parametrize(
    "name",
    ["", "   ", "A", "a_b", "-a", "a-", "x" * 65, "../x", "a/b", "a\\b", ".hidden", "a.md", "a\0", "\0", "a\nb",
     "é", "\ud800", "a b", "~", "a\u200b"],
)
def test_bad_names(name):
    with pytest.raises(library.BadName) as e:
        library.check_name(name)
    assert str(e.value) == RULE


def test_paths_and_templates():
    assert library.item_path("agent", "a") == "agents/a.md"
    assert library.item_path("skill", "a") == "skills/a/SKILL.md"
    assert library.taken_path("skill", "a") == "skills/a"
    assert library.taken_message("agent", "a") == "An agent named a already exists."
    assert library.taken_message("skill", "a") == "A skill named a already exists."
    agent = library.agent_template("rev")
    assert agent.startswith("---\nname: rev\ndescription: Describe when Claude should use this agent.\n# tools:")
    assert "model: inherit\n---\n\nWrite the agent's instructions here.\n" in agent
    assert library.skill_template("sk") == (
        "---\nname: sk\ndescription: Describe what this skill does and when to use it.\n---\n\n# sk\n\n"
        "Write the skill's instructions here.\n"
    )


# --- files (criteria 1, 2) --------------------------------------------------------------------------------------


def test_tree_lists_the_library_without_git(client, lib):
    tree = client.get("/api/ai/tree").json()
    assert tree == [
        {"path": "agents", "kind": "folder"},
        {"path": "agents/reviewer.md", "kind": "file"},
        {"path": "shared.md", "kind": "file"},
        {"path": "skills", "kind": "folder"},
        {"path": "skills/x", "kind": "folder"},
        {"path": "skills/x/SKILL.md", "kind": "file"},
    ]


def test_read_and_save(client, lib):
    got = client.get("/api/ai/file", params={"path": "shared.md"})
    assert got.status_code == 200 and got.content == b"shared\n"
    assert got.headers["cache-control"] == "no-store"
    assert got.headers["content-type"].startswith("text/markdown")
    base = got.headers["x-version"]
    saved = client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"changed\n")
    assert saved.status_code == 200, saved.text
    assert commits(lib)[0] == "Edit shared.md"
    assert saved.json()["version"] == client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    # the stale base now
    stale = client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"lost\n")
    assert stale.status_code == 409
    assert (lib / "shared.md").read_text() == "changed\n"


def test_save_commits_only_its_own_path(client, lib):
    (lib / "loose.md").write_text("edited on the Pi\n")
    base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    assert client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"x").status_code == 200
    assert git(lib, "show", "--name-only", "--format=", "HEAD") == "shared.md"
    assert "loose.md" in git(lib, "status", "--porcelain")


def test_save_over_4_mb_is_413(client, lib):
    big = b"x" * (4 * 1024 * 1024 + 1)
    assert client.put("/api/ai/file", params={"path": "shared.md", "base": "x"}, content=big).status_code == 413


def test_a_file_git_ignores_is_saved_not_committed(client, lib):
    (lib / ".gitignore").write_text("local.md\n")
    git(lib, "add", ".gitignore")
    git(lib, *files.AUTHOR, "commit", "-qm", "ignore")
    (lib / "local.md").write_text("a")
    base = client.get("/api/ai/file", params={"path": "local.md"}).headers["x-version"]
    assert client.put("/api/ai/file", params={"path": "local.md", "base": base}, content=b"b").status_code == 200
    assert (lib / "local.md").read_text() == "b"
    assert commits(lib)[0] == "ignore"


def test_missing_file_and_folder_are_404(client, lib):
    assert client.get("/api/ai/file", params={"path": "nope.md"}).status_code == 404
    assert client.get("/api/ai/file", params={"path": "agents"}).status_code == 404
    assert client.put("/api/ai/file", params={"path": "nope.md", "base": ""}, content=b"x").status_code == 404
    assert not (lib / "nope.md").exists()


BAD_PATHS = [
    "../x",
    "../../etc/passwd",
    "agents/../../x",
    "/etc/passwd",
    ".git/config",
    ".git/HEAD",
    "agents/../.git/config",
    "a\0b",
    "shared.md\0",
    "\0",
    "",
]


@pytest.mark.parametrize("path", BAD_PATHS)
def test_bad_paths_are_400_never_500(client, lib, path):
    got = client.get("/api/ai/file", params={"path": path})
    assert got.status_code == 400, (got.status_code, got.text)
    assert got.json()["detail"]
    put = client.put("/api/ai/file", params={"path": path, "base": "x"}, content=b"pwned")
    assert put.status_code == 400, (put.status_code, put.text)
    assert git(lib, "status", "--porcelain") == ""


@pytest.mark.parametrize("path", ["x" * 5000, "a/" * 3000 + "b", "%00", "\u2028", "agents/../agents/reviewer.md/x"])
def test_odd_paths_are_4xx_never_500(client, lib, path):
    for got in [
        client.get("/api/ai/file", params={"path": path}),
        client.put("/api/ai/file", params={"path": path, "base": "x"}, content=b"w"),
    ]:
        assert 400 <= got.status_code < 500, (got.status_code, got.text)
    assert git(lib, "status", "--porcelain") == ""


def test_symlinks_out_of_the_library_are_refused(client, lib, tmp_path):
    secret = tmp_path / "secret.txt"
    secret.write_text("secret")
    os.symlink(secret, lib / "link.md")
    os.symlink(tmp_path, lib / "outdir")
    os.symlink(lib / ".git", lib / "gitlink")
    for path in ["link.md", "outdir/secret.txt", "gitlink/config"]:
        assert client.get("/api/ai/file", params={"path": path}).status_code == 400, path
        assert client.put("/api/ai/file", params={"path": path, "base": "x"}, content=b"w").status_code == 400, path
    assert secret.read_text() == "secret"


def test_no_library_is_404_on_every_file_route(client, data_dir):
    for response in [
        client.get("/api/ai/tree"),
        client.get("/api/ai/file", params={"path": "shared.md"}),
        client.get("/api/ai/file", params={"path": "../x"}),
        client.put("/api/ai/file", params={"path": "shared.md", "base": "x"}, content=b"text"),
        client.post("/api/ai/agents", json={"name": "my-agent"}),
        client.post("/api/ai/skills", json={"name": "my-skill"}),
    ]:
        assert response.status_code == 404, response.request.url
        assert response.json() == {"detail": NO_LIBRARY}


def test_files_and_creates_work_with_the_database_down(client, lib, db_down):
    assert client.get("/health").json()["database"] == "down"
    assert client.get("/api/ai/tree").status_code == 200
    got = client.get("/api/ai/file", params={"path": "shared.md"})
    assert got.status_code == 200
    base = got.headers["x-version"]
    assert client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"x").status_code == 200
    assert client.post("/api/ai/agents", json={"name": "offline"}).status_code == 201
    assert client.post("/api/ai/skills", json={"name": "offline"}).status_code == 201


def test_a_failed_commit_on_save_is_500_with_git_s_message(client, lib):
    hook = lib / ".git" / "hooks" / "pre-commit"
    hook.write_text("#!/bin/sh\necho refused by hook >&2\nexit 1\n")
    hook.chmod(0o755)
    base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    got = client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"kept\n")
    assert got.status_code == 500
    assert "refused by hook" in got.json()["detail"]
    assert (lib / "shared.md").read_text() == "kept\n"  # left for the next commit, as a project save


# --- new agents and skills (criteria 3, 4) ----------------------------------------------------------------------


def test_new_agent(client, lib):
    got = client.post("/api/ai/agents", json={"name": "  code-reviewer "})
    assert got.status_code == 201, got.text
    assert got.json()["path"] == "agents/code-reviewer.md"
    assert (lib / "agents" / "code-reviewer.md").read_text() == library.agent_template("code-reviewer")
    assert commits(lib)[0] == "New agent code-reviewer" and len(commits(lib)) == 2
    assert git(lib, "show", "--name-only", "--format=", "HEAD") == "agents/code-reviewer.md"
    assert git(lib, "log", "-1", "--format=%an") == "Spaternum"
    read = client.get("/api/ai/file", params={"path": "agents/code-reviewer.md"})
    assert got.json()["version"] == read.headers["x-version"]


def test_new_skill_makes_its_folder(client, lib):
    got = client.post("/api/ai/skills", json={"name": "deploy"})
    assert got.status_code == 201, got.text
    assert got.json()["path"] == "skills/deploy/SKILL.md"
    assert (lib / "skills" / "deploy" / "SKILL.md").read_text() == library.skill_template("deploy")
    assert commits(lib)[0] == "New skill deploy"
    read = client.get("/api/ai/file", params={"path": "skills/deploy/SKILL.md"})
    assert got.json()["version"] == read.headers["x-version"]


def test_missing_agents_and_skills_folders_are_made(client, lib):
    git(lib, "rm", "-rq", "agents", "skills")
    git(lib, *files.AUTHOR, "commit", "-qm", "empty")
    assert client.post("/api/ai/agents", json={"name": "a"}).status_code == 201
    assert client.post("/api/ai/skills", json={"name": "s"}).status_code == 201
    assert (lib / "agents" / "a.md").is_file() and (lib / "skills" / "s" / "SKILL.md").is_file()


def test_create_commits_only_its_own_path(client, lib):
    (lib / "shared.md").write_text("edited on the Pi\n")
    git(lib, "add", "shared.md")  # even staged
    assert client.post("/api/ai/agents", json={"name": "a"}).status_code == 201
    assert git(lib, "show", "--name-only", "--format=", "HEAD") == "agents/a.md"
    assert (lib / "shared.md").read_text() == "edited on the Pi\n"


def test_taken_names_are_409(client, lib):
    assert client.post("/api/ai/agents", json={"name": "reviewer"}).json() == {
        "detail": "An agent named reviewer already exists."
    }
    got = client.post("/api/ai/skills", json={"name": " x "})
    assert got.status_code == 409 and got.json() == {"detail": "A skill named x already exists."}
    (lib / "skills" / "plain").write_text("a file")
    assert client.post("/api/ai/skills", json={"name": "plain"}).status_code == 409  # a file is taken too
    # an agent and a skill may share a name
    assert client.post("/api/ai/skills", json={"name": "reviewer"}).status_code == 201
    assert client.post("/api/ai/agents", json={"name": "x"}).status_code == 201


@pytest.mark.parametrize("kind", ["agents", "skills"])
@pytest.mark.parametrize("name", ["", "A", "a_b", "-a", "a-", "x" * 65, "../x", "a/b", ".x", "a\0", "/etc/x", "..", "."])
def test_bad_names_are_422_and_nothing_is_written(client, lib, kind, name):
    before = files.tree_at(lib)
    got = client.post(f"/api/ai/{kind}", json={"name": name})
    assert got.status_code == 422, got.text
    assert got.json() == {"detail": RULE}
    assert files.tree_at(lib) == before and len(commits(lib)) == 1


def test_a_lone_surrogate_name_is_422(client, lib):
    got = client.post("/api/ai/agents", content=b'{"name": "\\ud800"}', headers={"Content-Type": "application/json"})
    assert got.status_code == 422


def test_a_link_for_agents_or_skills_is_refused(client, lib, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    git(lib, "rm", "-rq", "agents")
    os.symlink(outside, lib / "agents")
    got = client.post("/api/ai/agents", json={"name": "a"})
    assert got.status_code == 409 and "not a folder" in got.json()["detail"]
    assert list(outside.iterdir()) == []
    (lib / "skills" / "x" / "SKILL.md").unlink()
    git(lib, "rm", "-rq", "--cached", "skills")
    (lib / "skills" / "x").rmdir()
    (lib / "skills").rmdir()
    (lib / "skills").write_text("a file")
    assert client.post("/api/ai/skills", json={"name": "s"}).status_code == 409


def test_a_failed_commit_leaves_nothing(client, lib):
    hook = lib / ".git" / "hooks" / "pre-commit"
    hook.write_text("#!/bin/sh\necho no commits today >&2\nexit 1\n")
    hook.chmod(0o755)
    before = files.tree_at(lib)
    for kind, name in [("agents", "a"), ("skills", "s")]:
        got = client.post(f"/api/ai/{kind}", json={"name": name})
        assert got.status_code == 500
        assert got.json()["detail"].startswith("Couldn't commit the new file: ")
        assert "no commits today" in got.json()["detail"]
    assert files.tree_at(lib) == before
    assert git(lib, "status", "--porcelain") == "" and len(commits(lib)) == 1
    hook.unlink()
    assert client.post("/api/ai/skills", json={"name": "s"}).status_code == 201  # the name is free again


def test_a_failed_commit_removes_the_folders_it_made(lib):
    git(lib, "rm", "-rq", "agents")
    git(lib, *files.AUTHOR, "commit", "-qm", "no agents")
    hook = lib / ".git" / "hooks" / "pre-commit"
    hook.write_text("#!/bin/sh\nexit 1\n")
    hook.chmod(0o755)
    with pytest.raises(library.CommitFailed):
        library.create_item(lib, "agent", "a")
    assert not (lib / "agents").exists()


def test_two_creates_of_the_same_name_at_once(lib):
    results = []
    barrier = threading.Barrier(4)

    def create():
        barrier.wait()
        try:
            results.append(library.create_item(lib, "skill", "same"))
        except library.Taken:
            results.append("taken")

    threads = [threading.Thread(target=create) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count("taken") == 3
    assert commits(lib).count("New skill same") == 1


# --- main chats (criteria 5, 6, 7) ------------------------------------------------------------------------------

MAIN = [
    {"session": "spaternum-_ai_3", "remote": "session_01C"},
    {"session": "spaternum-_ai", "remote": "session_01A"},
    {"session": "spaternum-_ai_10", "remote": "session_01D"},
    {"session": "spaternum-_ai_2", "remote": "session_01B"},
]


def create_project(client, name):
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE projects")
    got = client.post("/api/projects", json={"name": name})
    assert got.status_code == 201, got.text
    return got.json()


def test_main_chats_in_order_and_never_mixed_with_project_chats(client, data_dir):
    site = create_project(client, "site")
    chat = {"folder": "site", "session": "spaternum-site", "remote": "session_01S"}
    assert client.put("/api/projects/chats", json={"chats": [chat], "main": MAIN}).status_code == 200
    got = client.get("/api/ai/chats").json()
    assert got["reported_at"] is not None
    assert [c["session"] for c in got["chats"]] == ["spaternum-_ai", "spaternum-_ai_2", "spaternum-_ai_3", "spaternum-_ai_10"]
    assert got["chats"][0] == {"session": "spaternum-_ai", "remote": "session_01A"}
    assert client.get(f"/api/projects/{site['id']}/chats").json()["chats"] == [
        {"session": "spaternum-site", "remote": "session_01S"}
    ]


def test_new_main_chat_is_answered_once(client):
    assert client.put("/api/projects/chats", json={"chats": []}).json()["start_main"] is False
    assert client.post("/api/ai/chats/new").json() == {"status": "asked"}
    assert client.post("/api/ai/chats/new").json() == {"status": "asked"}  # twice: still one start
    assert client.put("/api/projects/chats", json={"chats": []}).json()["start_main"] is True
    assert client.put("/api/projects/chats", json={"chats": []}).json()["start_main"] is False


def test_a_refused_report_keeps_the_ask(client):
    client.post("/api/ai/chats/new")
    assert client.put("/api/projects/chats", json={"chats": [], "main": "x"}).status_code == 422
    assert client.put("/api/projects/chats", json={"chats": []}).json()["start_main"] is True


def chats_events(listener, timeout=1.0):
    events = []
    for n in listener.notifies(timeout=timeout):
        if n.payload.startswith("{") and json.loads(n.payload)["type"] == "chats":
            events.append(json.loads(n.payload))
    return events


def test_a_change_in_main_sends_one_chats_event(client):
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        client.put("/api/projects/chats", json={"chats": [], "main": MAIN[:1]})
        assert chats_events(listener) == [{"type": "chats", "project": "ai"}]
        client.put("/api/projects/chats", json={"chats": [], "main": MAIN[:1]})  # unchanged
        assert chats_events(listener) == []
        changed = [{"session": "spaternum-_ai", "remote": "session_01Z"}]  # its remote changed
        client.put("/api/projects/chats", json={"chats": [], "main": changed})
        assert chats_events(listener) == [{"type": "chats", "project": "ai"}]
        client.put("/api/projects/chats", json={"chats": []})  # ended
        assert chats_events(listener) == [{"type": "chats", "project": "ai"}]
        client.put("/api/projects/chats", json={"chats": []})
        assert chats_events(listener) == []


def test_project_and_main_events_together(client, data_dir):
    site = create_project(client, "site")
    chat = {"folder": "site", "session": "spaternum-site", "remote": "session_01S"}
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        client.put("/api/projects/chats", json={"chats": [chat], "main": MAIN[:1]})
        events = chats_events(listener)
        assert sorted(e["project"] for e in events) == sorted([site["id"], "ai"])


def test_the_report_counts_with_the_database_down(client, db_down):
    client.post("/api/ai/chats/new")
    got = client.put("/api/projects/chats", json={"chats": [], "main": MAIN[:2]})
    assert got.status_code == 200 and got.json()["start_main"] is True
    assert len(client.get("/api/ai/chats").json()["chats"]) == 2
