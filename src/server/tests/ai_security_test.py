"""Security and bug hunt on the AI library routes (planning/specs/ai-menu/01-server_spec.md, /api/ai).

Tests only, no fixes: a failing test here names a bug found by the review of feature ai-menu. Passing tests pin what
was checked and found sound. Every test works on a temporary DATA_DIR with its own ai/ repo (fixtures of ai_test)."""

import os
import subprocess

import pytest

from ai_test import commits, data_dir, db_down, fresh_reports, git, lib, make_library  # noqa: F401  (fixtures)
from spaternum.projects import files

REMOTE = "session_01ABC"


# --- auth -------------------------------------------------------------------------------------------------------

AI_ROUTES = [
    ("get", "/api/ai/tree", {}),
    ("get", "/api/ai/file?path=shared.md", {}),
    ("put", "/api/ai/file?path=shared.md&base=x", {"content": b"pwned"}),
    ("post", "/api/ai/agents", {"json": {"name": "evil"}}),
    ("post", "/api/ai/skills", {"json": {"name": "evil"}}),
    ("get", "/api/ai/chats", {}),
    ("post", "/api/ai/chats/new", {}),
]


@pytest.mark.parametrize("method,url,kw", AI_ROUTES)
def test_every_ai_route_needs_the_token(lib, client, method, url, kw):
    for auth in ["", "Bearer", "Bearer wrong", "Basic eDp4", client.headers["authorization"] + "x"]:
        got = client.request(method.upper(), url, headers={"Authorization": auth}, **kw)
        assert got.status_code == 401, (url, auth, got.status_code)
    assert git(lib, "status", "--porcelain") == ""
    assert not (lib / "agents" / "evil.md").exists()


# --- saves commit only their own file ---------------------------------------------------------------------------


def test_save_does_not_commit_changes_someone_else_staged(client, lib):
    """Spec (Error and failure paths): 'The ai/ repo's working copy has changes not committed (someone edited on the
    Pi): a save or create commits only its own path.' write_at runs `git commit` without a pathspec, so whatever is
    already in the index (a `git add` on the Pi, or a file left staged by an earlier failed save) is committed too,
    under the message "Edit <the saved path>"."""
    (lib / "loose.md").write_text("staged on the Pi, not meant for the next save\n")
    git(lib, "add", "loose.md")
    base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    assert client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"x").status_code == 200
    assert git(lib, "show", "--name-only", "--format=", "HEAD") == "shared.md"


def test_a_save_that_changes_nothing_does_not_commit_someone_else_s_staged_file(client, lib):
    """Same root cause: saving a file unchanged still commits the index when anything else is staged ("Edit
    shared.md" holding only loose.md)."""
    (lib / "loose.md").write_text("staged elsewhere\n")
    git(lib, "add", "loose.md")
    got = client.get("/api/ai/file", params={"path": "shared.md"})
    before = commits(lib)
    saved = client.put("/api/ai/file", params={"path": "shared.md", "base": got.headers["x-version"]}, content=got.content)
    assert saved.status_code == 200
    assert commits(lib) == before


# --- ai/ that isn't its own repo --------------------------------------------------------------------------------


def test_a_library_folder_without_its_own_git_never_commits_into_a_repo_above_it(client, data_dir):
    """DATA_DIR/ai/ exists but has no .git (copied by hand, a broken setup). library_root only checks is_dir, and git
    walks up: when DATA_DIR sits inside any git repo, a save or a create commits into THAT repo ("Edit ai/…", "New
    agent …"). The PC's ai.rs refuses exactly this case ("is not a git clone"); the server should too (404/4xx)."""
    git(data_dir, "init", "-q", "--initial-branch=main")
    git(data_dir, *files.AUTHOR, "commit", "-q", "--allow-empty", "-m", "outer")
    ai = files.ai_dir(data_dir)
    (ai / "agents").mkdir(parents=True)
    (ai / "shared.md").write_text("shared\n")
    got = client.get("/api/ai/file", params={"path": "shared.md"})
    if got.status_code == 200:
        client.put("/api/ai/file", params={"path": "shared.md", "base": got.headers["x-version"]}, content=b"x")
    created = client.post("/api/ai/agents", json={"name": "stray"})
    assert created.status_code != 201, created.text
    assert commits(data_dir) == ["outer"]


# --- hooks, config, filters: nothing a route writes can run on the server -----------------------------------------


@pytest.mark.parametrize(
    "path",
    [".git/hooks/pre-commit", ".git/config", "./.git/config", "agents/../.git/hooks/post-commit", ".git//config",
     "skills/x/../../.git/info/attributes"],
)
def test_nothing_under_git_can_be_written(client, lib, path):
    hooks = lib / ".git" / "hooks"
    (hooks / "pre-commit").write_text("#!/bin/sh\nexit 0\n")  # exists, so only the .git check stands in the way
    (hooks / "post-commit").write_text("#!/bin/sh\nexit 0\n")
    (lib / ".git" / "info").mkdir(exist_ok=True)
    (lib / ".git" / "info" / "attributes").write_text("")
    config = (lib / ".git" / "config").read_bytes()
    got = client.put("/api/ai/file", params={"path": path, "base": "x"}, content=b"#!/bin/sh\ntouch /tmp/pwned\n")
    assert got.status_code == 400, (path, got.status_code)
    assert (lib / ".git" / "config").read_bytes() == config
    assert (hooks / "pre-commit").read_text() == "#!/bin/sh\nexit 0\n"


def test_a_saved_gitattributes_filter_runs_nothing_on_commit(client, lib, tmp_path):
    """A tracked .gitattributes can be edited like any file; a filter or diff driver needs .git/config, which no route
    reaches, so the server's commit runs no program named in it."""
    (lib / ".gitattributes").write_text("")
    git(lib, "add", ".gitattributes")
    git(lib, *files.AUTHOR, "commit", "-qm", "attrs")
    marker = tmp_path / "ran"
    base = client.get("/api/ai/file", params={"path": ".gitattributes"}).headers["x-version"]
    text = f"* filter=evil diff=evil\n[filter \"evil\"]\n\tclean = touch {marker}\n".encode()
    assert client.put("/api/ai/file", params={"path": ".gitattributes", "base": base}, content=text).status_code == 200
    base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    assert client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"y").status_code == 200
    assert not marker.exists()


def test_a_symlink_to_the_library_itself_cannot_reach_git(client, lib):
    os.symlink(".", lib / "self")
    os.symlink("..", lib / "agents" / "up")
    for path in ["self/.git/config", "agents/up/.git/config", "self/self/.git/HEAD"]:
        assert client.get("/api/ai/file", params={"path": path}).status_code == 400, path
        assert client.put("/api/ai/file", params={"path": path, "base": "x"}, content=b"w").status_code == 400, path


def test_a_nested_git_folder_is_refused(client, lib):
    nested = lib / "skills" / "x" / ".git"
    nested.mkdir()
    (nested / "config").write_text("[core]\n")
    assert client.get("/api/ai/file", params={"path": "skills/x/.git/config"}).status_code == 400


# --- odd paths ----------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    ["%2e%2e/x", "..%2fx", "..\\x", "agents\\..\\..\\x", "\uff0e\uff0e/x", "agents/\u2024\u2024/x", "~/.ssh/id_rsa",
     "//etc/passwd", "file:///etc/passwd"],
)
def test_encoded_and_unicode_paths_never_leave_the_library(client, lib, path):
    for got in [
        client.get("/api/ai/file", params={"path": path}),
        client.put("/api/ai/file", params={"path": path, "base": "x"}, content=b"w"),
    ]:
        assert 400 <= got.status_code < 500, (path, got.status_code, got.text)
    assert git(lib, "status", "--porcelain") == ""


def test_a_raw_encoded_dot_dot_in_the_query_is_refused(client, lib):
    for url in ["/api/ai/file?path=%2e%2e%2f%2e%2e%2fetc%2fpasswd", "/api/ai/file?path=%2E%2E/.git/config"]:
        got = client.get(url)
        assert got.status_code == 400, (url, got.status_code)


# --- the tree -----------------------------------------------------------------------------------------------------


def test_the_tree_survives_an_unreadable_folder(client, lib):
    locked = lib / "locked"
    (locked / "inner").mkdir(parents=True)
    locked.chmod(0o000)
    try:
        if os.access(locked, os.R_OK):
            pytest.skip("running as root: modes are ignored")
        got = client.get("/api/ai/tree")
        assert got.status_code == 200, got.text
        assert {"path": "locked", "kind": "folder"} in got.json()
    finally:
        locked.chmod(0o755)


def test_the_tree_does_not_follow_a_link_loop_or_a_link_out(client, lib, tmp_path):
    outside = tmp_path / "outside"
    (outside / "deep").mkdir(parents=True)
    (outside / "deep" / "secret.txt").write_text("s")
    os.symlink(lib, lib / "loop")
    os.symlink(outside, lib / "out")
    got = client.get("/api/ai/tree")
    assert got.status_code == 200
    paths = [e["path"] for e in got.json()]
    assert not any(p.startswith(("loop/", "out/")) for p in paths), paths


# --- saving errors are answered, not crashed ------------------------------------------------------------------------


def test_a_file_the_server_cannot_write_is_answered_not_a_bare_500(client, lib):
    """write_at's file.write_bytes raises PermissionError (or ENOSPC, EROFS…), which save_file doesn't catch: the
    answer is FastAPI's bare 500 'Internal Server Error' with a traceback in the log, unlike every other failure on
    this route, which says what happened. (Project saves share it; the AI route was meant to say why.)"""
    target = lib / "shared.md"
    base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    target.chmod(0o444)
    try:
        if os.access(target, os.W_OK):
            pytest.skip("running as root: modes are ignored")
        try:
            got = client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=b"x")
        except OSError as e:  # the TestClient re-raises what the route didn't catch
            pytest.fail(f"unhandled in save_file, the client gets a bare 500: {e!r}")
        assert got.status_code in (403, 409, 500, 507) and got.json()["detail"], got.text
    finally:
        target.chmod(0o644)


# --- main chats in the report ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "session",
    ["spaternum-_ai\n", "spaternum-_ai_2\n", "spaternum-_ai;rm -rf ~", "spaternum-_ai_2:0", "spaternum-_ai_-1",
     "spaternum-_ai_1.5", "spaternum-_ai $(id)", "spaternum-_ai_\u0661", "SPATERNUM-_AI"],
)
def test_main_sessions_tmux_could_misread_are_refused(client, session):
    got = client.put("/api/projects/chats", json={"chats": [], "main": [{"session": session, "remote": REMOTE}]})
    assert got.status_code == 422, (session, got.status_code)
    assert client.get("/api/ai/chats").json()["chats"] == []


def test_a_project_chat_named_like_the_main_chat_is_refused(client):
    got = client.put(
        "/api/projects/chats", json={"chats": [{"folder": "_ai", "session": "spaternum-_ai", "remote": REMOTE}]}
    )
    assert got.status_code == 422


@pytest.mark.parametrize("main", [None, "x", [1], [{"session": "spaternum-_ai"}], {"session": "spaternum-_ai"}])
def test_malformed_main_lists_are_422_never_500(client, main):
    got = client.put("/api/projects/chats", json={"chats": [], "main": main})
    assert got.status_code == 422, (main, got.status_code)


def test_a_huge_main_number_is_refused_and_the_list_keeps_working(client):
    """An unbounded session number made ai.main_order call int() on 5000 digits (Python refuses over 4300:
    ValueError), so one report made every GET /api/ai/chats a 500. The number now has at most 4 digits: such a report
    is refused with 422, and the list still answers from the last good report."""
    good = [{"session": "spaternum-_ai", "remote": REMOTE}, {"session": "spaternum-_ai_9999", "remote": REMOTE}]
    assert client.put("/api/projects/chats", json={"chats": [], "main": good}).status_code == 200
    main = [{"session": "spaternum-_ai_" + "9" * 5000, "remote": REMOTE}, {"session": "spaternum-_ai", "remote": REMOTE}]
    assert client.put("/api/projects/chats", json={"chats": [], "main": main}).status_code == 422
    assert client.put("/api/projects/chats", json={"chats": [], "main": [{"session": "spaternum-_ai_10000", "remote": REMOTE}]}).status_code == 422
    got = client.get("/api/ai/chats")
    assert got.status_code == 200, got.text
    assert [c["session"] for c in got.json()["chats"]] == ["spaternum-_ai", "spaternum-_ai_9999"]


def test_start_main_is_answered_once_even_when_asked_twice(client):
    assert client.post("/api/ai/chats/new").status_code == 200
    assert client.post("/api/ai/chats/new").status_code == 200
    answers = [client.put("/api/projects/chats", json={"chats": []}).json()["start_main"] for _ in range(3)]
    assert answers == [True, False, False]


def test_two_saves_at_once_with_the_same_base_one_wins(client, lib):
    import threading

    base = client.get("/api/ai/file", params={"path": "shared.md"}).headers["x-version"]
    codes = []

    def save(text):
        codes.append(client.put("/api/ai/file", params={"path": "shared.md", "base": base}, content=text).status_code)

    threads = [threading.Thread(target=save, args=(f"v{i}\n".encode(),)) for i in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(codes) == [200, 409, 409, 409]
    assert git(lib, "status", "--porcelain") == ""
    assert subprocess.run(["git", "fsck", "--no-progress"], cwd=lib).returncode == 0


def test_an_empty_path_is_400_and_paths_the_os_cannot_find_are_404(client, lib):
    """01 Results (R4): an empty path answers 400 "the path is empty"; a symlink loop or an over-long path is resolved
    without error and the OS finds no file there, so 404 (the "unusable path" 400 is only for a path resolving refuses)."""
    got = client.get("/api/ai/file", params={"path": ""})
    assert (got.status_code, got.json()["detail"]) == (400, "the path is empty")
    os.symlink("loop-b", lib / "loop-a")
    os.symlink("loop-a", lib / "loop-b")
    for path in ["loop-a", "x" * 5000]:
        assert client.get("/api/ai/file", params={"path": path}).status_code == 404, path
