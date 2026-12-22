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
