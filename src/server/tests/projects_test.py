"""planning/specs/projects_spec.md — project rows (track A)."""

import uuid

import psycopg
import pytest

from conftest import TEST_URL
from spaternum.projects.data import folder_name


@pytest.fixture(autouse=True)
def empty():
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE projects")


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


def test_tree_and_file_need_a_known_project(client):
    unknown = uuid.uuid4()
    assert client.get(f"/api/projects/{unknown}/tree").status_code == 404
    assert client.get(f"/api/projects/{unknown}/file?path=CLAUDE.md").status_code == 404
