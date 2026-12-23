"""The project watcher (planning/specs/projects_spec.md, Live updates)."""

import dataclasses
import json
import subprocess

import psycopg
import pytest

from conftest import TEST_URL
from spaternum.projects import files, watcher


def git(folder, *args):
    return subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True, text=True).stdout.strip()


def commit(repo, path, text, message="change"):
    (repo / path).parent.mkdir(parents=True, exist_ok=True)
    (repo / path).write_text(text)
    git(repo, "add", "--all")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", message)
    return git(repo, "rev-parse", "HEAD")


@pytest.fixture
def repo(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "--initial-branch=main")
    return repo


def test_read_head_with_no_commit_is_none(repo):
    assert watcher.read_head(repo) is None


def test_read_head_from_a_loose_ref(repo):
    sha = commit(repo, "a.md", "a")
    assert (repo / ".git" / "refs" / "heads" / "main").is_file()
    assert watcher.read_head(repo) == sha


def test_read_head_from_packed_refs(repo):
    sha = commit(repo, "a.md", "a")
    git(repo, "pack-refs", "--all")
    assert not (repo / ".git" / "refs" / "heads" / "main").exists()
    assert watcher.read_head(repo) == sha


def test_read_head_detached(repo):
    first = commit(repo, "a.md", "a")
    commit(repo, "b.md", "b")
    git(repo, "checkout", "-q", first)
    assert watcher.read_head(repo) == first


def test_read_head_of_a_missing_folder_raises(tmp_path):
    with pytest.raises(OSError):
        watcher.read_head(tmp_path / "nope")


def test_changed_paths(repo):
    first = commit(repo, "a.md", "a")
    second = commit(repo, "docs/b.md", "b")
    assert watcher.changed_paths(repo, first, second) == ["docs/b.md"]
    assert watcher.changed_paths(repo, None, second) == ["a.md", "docs/b.md"]


@pytest.fixture
def fast(monkeypatch):
    monkeypatch.setattr(watcher, "INTERVAL", 0.05)


@pytest.fixture
def data_dir(fast, client, tmp_path):
    settings = client.app.state.settings
    client.app.state.settings = dataclasses.replace(settings, data_dir=tmp_path)
    files.install_template(tmp_path)
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE projects")
    yield tmp_path
    client.app.state.settings = settings


def files_events(listener, timeout=5):
    """The files events heard within timeout (stops at the first)."""
    for n in listener.notifies(timeout=timeout):
        if n.payload.startswith("{") and json.loads(n.payload)["type"] == "files":
            return json.loads(n.payload)
    return None


def test_a_save_and_a_push_each_send_a_files_event(fast, client, data_dir, tmp_path_factory):
    project = client.post("/api/projects", json={"name": "Watched"}).json()
    server = data_dir / "projects" / "watched"
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        # a round that only records the new project, then nothing moves: no event
        assert files_events(listener, timeout=0.5) is None

        url = f"/api/projects/{project['id']}/file"
        base = client.get(url, params={"path": "CLAUDE.md"}).headers["x-version"]
        assert client.put(url, params={"path": "CLAUDE.md", "base": base}, content=b"# saved\n").status_code == 200
        assert files_events(listener) == {"type": "files", "project": project["id"], "paths": ["CLAUDE.md"]}

        pc = tmp_path_factory.mktemp("pc") / "watched"
        subprocess.run(["git", "clone", "--quiet", str(server), str(pc)], check=True)
        commit(pc, "docs/new.md", "from the PC\n")
        git(pc, "push", "--quiet", "origin", "main")
        assert files_events(listener) == {"type": "files", "project": project["id"], "paths": ["docs/new.md"]}


def test_a_missing_folder_is_skipped_and_others_still_watched(fast, client, data_dir):
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute(
            "INSERT INTO projects (id, name, folder)"
            " VALUES (gen_random_uuid(), 'Ghost', 'ghost')"
        )
    project = client.post("/api/projects", json={"name": "Alive"}).json()
    repo = data_dir / "projects" / "alive"
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        assert files_events(listener, timeout=0.5) is None  # recorded
        commit(repo, "x.md", "x")
        assert files_events(listener) == {"type": "files", "project": project["id"], "paths": ["x.md"]}


def make_ai(data_dir):
    """The AI library (ai-menu/01-server_spec.md, Test setup): a repo that takes pushes, one commit."""
    root = files.ai_dir(data_dir)
    root.mkdir()
    git(root, "init", "-q", "--initial-branch=main")
    git(root, "config", "receive.denyCurrentBranch", "updateInstead")
    commit(root, "shared.md", "shared\n", "start")
    return root


def test_the_ai_library_sends_files_events_for_a_save_and_a_push(fast, client, data_dir, tmp_path_factory):
    root = make_ai(data_dir)
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        assert files_events(listener, timeout=0.5) is None  # first sight: only recorded

        base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
        assert client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"saved\n").status_code == 200
        assert files_events(listener) == {"type": "files", "project": "ai", "paths": ["shared.md"]}

        pc = tmp_path_factory.mktemp("pc") / "ai"
        subprocess.run(["git", "clone", "--quiet", str(root), str(pc)], check=True)
        commit(pc, "agents/new.md", "from the PC\n")
        git(pc, "push", "--quiet", "origin", "main")
        assert files_events(listener) == {"type": "files", "project": "ai", "paths": ["agents/new.md"]}


def test_the_ai_library_is_kept_while_projects_come_and_go(fast, client, data_dir):
    root = make_ai(data_dir)
    project = client.post("/api/projects", json={"name": "Brief"}).json()
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        assert files_events(listener, timeout=0.5) is None
        client.post(f"/api/projects/{project['id']}/archive")  # a prune round must not drop "ai"
        assert files_events(listener, timeout=0.3) is None
        commit(root, "late.md", "x")
        assert files_events(listener) == {"type": "files", "project": "ai", "paths": ["late.md"]}


def test_no_ai_folder_doesnt_stop_a_project_s_event(fast, client, data_dir):
    project = client.post("/api/projects", json={"name": "Alone"}).json()
    repo = data_dir / "projects" / "alone"
    with psycopg.connect(TEST_URL, autocommit=True) as listener:
        listener.execute("LISTEN sync")
        assert files_events(listener, timeout=0.5) is None
        commit(repo, "x.md", "x")
        assert files_events(listener) == {"type": "files", "project": project["id"], "paths": ["x.md"]}
    # logged once, not every round: test_check_logs_a_missing_ai_once_without_the_database (the app's logging setup
    # replaces caplog's handler, and its watcher's first round races the fixture)


def test_check_logs_a_missing_ai_once_without_the_database(tmp_path, caplog):
    w = watcher.Watcher(pool=None, data_dir=lambda: tmp_path)
    w.active_projects = lambda: {}
    for _ in range(3):
        w.check()
    assert sum("the AI library skipped" in r.getMessage() for r in caplog.records) == 1
    assert watcher.AI in w.errors
    make_ai(tmp_path)
    w.check()  # now there: first sight, recorded, error forgotten
    assert watcher.AI not in w.errors and w.heads[watcher.AI] is not None
