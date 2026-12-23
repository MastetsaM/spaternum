"""planning/specs/ai-menu/00-contract_spec.md — the /api/ai shapes and stubs, the chat report's `main` and
`start_main`, and the root-based files helpers. The route bodies are tested by ai_test.py (01)."""

import subprocess
import uuid

import psycopg
import pytest

from conftest import TEST_URL
from spaternum.projects import files, routes

NO_LIBRARY = "The AI library isn't set up on the server (files/ai/)."

ROUTES = [
    ("get", "/api/ai/tree"),
    ("get", "/api/ai/file"),
    ("put", "/api/ai/file"),
    ("get", "/api/ai/chats"),
    ("post", "/api/ai/chats/new"),
    ("post", "/api/ai/agents"),
    ("post", "/api/ai/skills"),
]


@pytest.fixture(autouse=True)
def fresh_reports():
    routes.chat_reports.update(at=None, chats=[], start={}, main=[], start_main=False)
    yield
    routes.chat_reports.update(at=None, chats=[], start={}, main=[], start_main=False)


def schema(client) -> dict:
    return client.get("/openapi.json").json()


def ref(s: dict) -> str:
    return s["$ref"].rsplit("/", 1)[1]


def test_openapi_has_every_route_with_its_shape(client):
    spec = schema(client)
    paths = spec["paths"]
    for method, path in ROUTES:
        assert method in paths.get(path, {}), f"{method} {path}"

    def answer(method, path, code="200"):
        return paths[path][method]["responses"][code]["content"]["application/json"]["schema"]

    assert ref(answer("get", "/api/ai/tree")["items"]) == "TreeEntry"
    assert ref(answer("put", "/api/ai/file")) == "Saved"
    assert ref(answer("get", "/api/ai/chats")) == "AiChatLinks"
    assert ref(answer("post", "/api/ai/chats/new")) == "MainChatAsked"
    for path in ["/api/ai/agents", "/api/ai/skills"]:
        assert ref(answer("post", path, "201")) == "LibraryItem"
        body = paths[path]["post"]["requestBody"]["content"]["application/json"]["schema"]
        assert ref(body) == "NewLibraryItem"
    assert "text/plain" in paths["/api/ai/file"]["put"]["requestBody"]["content"]
    params = {p["name"] for p in paths["/api/ai/file"]["put"]["parameters"] if p["in"] == "query"}
    assert params == {"path", "base"}

    models = spec["components"]["schemas"]
    assert set(models["MainChat"]["properties"]) == {"session", "remote"}
    assert models["MainChat"]["properties"]["session"]["pattern"] == "^spaternum-_ai(_[0-9]{1,4})?$"
    assert set(models["AiChatLinks"]["properties"]) == {"reported_at", "chats"}
    assert set(models["AiChatLink"]["properties"]) == {"session", "remote"}
    assert set(models["LibraryItem"]["properties"]) == {"path", "version"}
    assert set(models["NewLibraryItem"]["properties"]) == {"name"}
    assert "main" in models["ChatReports"]["properties"]
    assert "main" not in models["ChatReports"].get("required", [])  # an older PC app leaves it out
    assert "start_main" in models["ChatReported"]["properties"]


@pytest.mark.parametrize("method,path", ROUTES)
def test_every_ai_route_needs_the_token(client, method, path):
    assert client.request(method, path, headers={"Authorization": ""}).status_code == 401
    assert client.request(method, path, headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_file_routes_answer_the_no_library_404(client):
    for response in [
        client.get("/api/ai/tree"),
        client.get("/api/ai/file", params={"path": "shared.md"}),
        client.put("/api/ai/file", params={"path": "shared.md", "base": "x"}, content=b"text"),
        client.post("/api/ai/agents", json={"name": "my-agent"}),
        client.post("/api/ai/skills", json={"name": "my-skill"}),
    ]:
        assert response.status_code == 404, response.request.url
        assert response.json() == {"detail": NO_LIBRARY}


@pytest.mark.parametrize(
    "method,path,kwargs",
    [
        ("get", "/api/ai/file", {}),  # no path
        ("put", "/api/ai/file", {"params": {"path": "a.md"}, "content": b"x"}),  # no base
        ("post", "/api/ai/agents", {}),  # no body
        ("post", "/api/ai/agents", {"json": {}}),
        ("post", "/api/ai/agents", {"json": {"name": 3}}),
        ("post", "/api/ai/skills", {"json": ["x"]}),
        ("post", "/api/ai/skills", {"content": b"{not json", "headers": {"Content-Type": "application/json"}}),
    ],
)
def test_bad_input_is_a_4xx_never_a_500(client, method, path, kwargs):
    response = client.request(method, path, **kwargs)
    assert 400 <= response.status_code < 500, (response.status_code, response.text)


def test_a_lone_surrogate_in_a_name_is_not_a_500(client):
    # valid JSON and a str: the stub's 404 now, the name rule's 422 once 01 fills the route
    body = b'{"name": "\\ud800"}'
    response = client.post("/api/ai/agents", content=body, headers={"Content-Type": "application/json"})
    assert response.status_code in (404, 422), response.text


def test_ai_chats_and_new_chat_answer_their_shapes(client):
    assert client.get("/api/ai/chats").json() == {"reported_at": None, "chats": []}
    assert client.post("/api/ai/chats/new").json() == {"status": "asked"}
    client.put("/api/projects/chats", json={"chats": []})
    got = client.get("/api/ai/chats").json()
    assert got["reported_at"] is not None and got["chats"] == []


def create_project(client, name):
    response = client.post("/api/projects", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
def data_dir(client, tmp_path):
    import dataclasses

    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE projects")
    settings = client.app.state.settings
    client.app.state.settings = dataclasses.replace(settings, data_dir=tmp_path)
    files.install_template(tmp_path)
    yield tmp_path
    client.app.state.settings = settings


def test_an_old_style_report_still_works_and_gets_start_main_false(client, data_dir):
    site = create_project(client, "site")
    chat = {"folder": "site", "session": "spaternum-site", "remote": "session_01A"}
    answer = client.put("/api/projects/chats", json={"chats": [chat]})
    assert answer.status_code == 200
    assert answer.json() == {"status": "reported", "start": [], "start_main": False}
    assert client.get(f"/api/projects/{site['id']}/chats").json()["chats"] == [
        {"session": "spaternum-site", "remote": "session_01A"}
    ]
    assert routes.chat_reports["main"] == []


def test_a_report_with_main_keeps_both_lists(client, data_dir):
    site = create_project(client, "site")
    chat = {"folder": "site", "session": "spaternum-site", "remote": "session_01A"}
    main = [{"session": "spaternum-_ai", "remote": "session_01M"}, {"session": "spaternum-_ai_2", "remote": "session_01N"}]
    answer = client.put("/api/projects/chats", json={"chats": [chat], "main": main})
    assert answer.status_code == 200, answer.text
    assert answer.json()["start_main"] is False
    assert [m.model_dump() for m in routes.chat_reports["main"]] == main
    # the project's chats as before, and no main chat among them
    assert client.get(f"/api/projects/{site['id']}/chats").json()["chats"] == [
        {"session": "spaternum-site", "remote": "session_01A"}
    ]
    # the next report replaces main too
    client.put("/api/projects/chats", json={"chats": [chat]})
    assert routes.chat_reports["main"] == []


@pytest.mark.parametrize(
    "report",
    [
        {"chats": [{"folder": "_ai", "session": "spaternum-_ai", "remote": "session_01A"}]},
        {"chats": [{"folder": "site", "session": "spaternum-_ai", "remote": "session_01A"}]},
        {"chats": [], "main": [{"session": "spaternum-site", "remote": "session_01A"}]},
        {"chats": [], "main": [{"session": "spaternum-ai", "remote": "session_01A"}]},
        {"chats": [], "main": [{"session": "spaternum-_ai_", "remote": "session_01A"}]},
        {"chats": [], "main": [{"session": "spaternum-_ai-2", "remote": "session_01A"}]},
        {"chats": [], "main": [{"session": "spaternum-_ai", "remote": "https://evil.example"}]},
        {"chats": [], "main": "spaternum-_ai"},
    ],
)
def test_main_and_project_chats_never_mix(client, report):
    before = list(routes.chat_reports["chats"]), list(routes.chat_reports["main"])
    assert client.put("/api/projects/chats", json=report).status_code == 422
    assert (routes.chat_reports["chats"], routes.chat_reports["main"]) == before  # a refused report changes nothing


def git(folder, *args):
    return subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True, text=True).stdout


def test_root_based_files_helpers(tmp_path):
    root = files.ai_dir(tmp_path)
    assert root == tmp_path / "ai"
    assert files.tree_at(root) == []  # no folder: nothing
    (root / "agents").mkdir(parents=True)
    (root / "shared.md").write_text("shared\n")
    (root / "agents" / "a.md").write_text("a\n")
    files.init_repo(root)
    git(root, "add", "--all")
    git(root, *files.AUTHOR, "commit", "-q", "-m", "start")

    assert files.tree_at(root) == [
        {"path": "agents", "kind": "folder"},
        {"path": "agents/a.md", "kind": "file"},
        {"path": "shared.md", "kind": "file"},
    ]
    file = files.read_at(root, "shared.md")
    assert file is not None and file.read_text() == "shared\n"
    assert files.read_at(root, "nope.md") is None
    for bad in ["../x", ".git/config", ""]:
        with pytest.raises(files.OutsideProject):
            files.read_at(root, bad)

    new = files.write_at(root, "shared.md", b"changed\n", files.version(file))
    assert new == files.version(file)
    assert git(root, "log", "-1", "--format=%s").strip() == "Edit shared.md"
    with pytest.raises(files.Changed):
        files.write_at(root, "shared.md", b"lost", "stale")
    with pytest.raises(FileNotFoundError):
        files.write_at(root, "nope.md", b"x", "")


def test_project_wrappers_still_use_the_project_folder(tmp_path):
    root = files.projects_dir(tmp_path) / "site"
    root.mkdir(parents=True)
    (root / "a.md").write_text("a")
    files.init_repo(root)
    git(root, "add", "--all")
    git(root, *files.AUTHOR, "commit", "-q", "-m", "start")
    assert files.tree(tmp_path, "site") == files.tree_at(root)
    assert files.read(tmp_path, "site", "a.md") == files.read_at(root, "a.md")
    assert files.tree(tmp_path, str(uuid.uuid4())) == []
    files.write(tmp_path, "site", "a.md", b"b", files.version(root / "a.md"))
    assert git(root, "log", "-1", "--format=%s").strip() == "Edit a.md"
