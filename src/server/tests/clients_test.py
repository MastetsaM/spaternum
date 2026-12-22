"""planning/specs/clients_spec.md — clients, minimal, and a project's client."""

import uuid

import psycopg
import pytest

from conftest import TEST_URL


@pytest.fixture(autouse=True)
def empty():
    with psycopg.connect(TEST_URL, autocommit=True) as conn:
        conn.execute("TRUNCATE clients, projects")


def new_client(client, name, notes=""):
    response = client.post("/api/clients", json={"name": name, "notes": notes})
    assert response.status_code == 201, response.text
    return response.json()


def test_create_list_change_archive_restore(client):
    acme = new_client(client, "  Acme  ", "pays late")
    assert acme["name"] == "Acme" and acme["notes"] == "pays late"
    bravo = new_client(client, "bravo")
    assert [c["name"] for c in client.get("/api/clients").json()] == ["Acme", "bravo"]  # by name, any case
    assert client.post("/api/clients", json={"name": "  "}).status_code == 422

    changed = client.patch(f"/api/clients/{acme['id']}", json={"notes": "pays on time now"}).json()
    assert changed["name"] == "Acme" and changed["notes"] == "pays on time now"

    assert client.post(f"/api/clients/{bravo['id']}/archive").json() == {"status": "archived"}
    assert [c["name"] for c in client.get("/api/clients").json()] == ["Acme"]
    shown = client.get(f"/api/clients/{bravo['id']}").json()  # still found by id, so a project can name it
    assert shown["name"] == "bravo" and shown["archived_at"] is not None
    assert client.patch(f"/api/clients/{bravo['id']}", json={"notes": "x"}).status_code == 404  # but not changed
    assert client.get(f"/api/clients/{uuid.uuid4()}").status_code == 404
    archived = client.get("/api/archive", params={"type": "client"}).json()
    assert [(a["module"], a["title"]) for a in archived] == [("clients", "bravo")]
    assert client.post(f"/api/archive/clients/{bravo['id']}/restore").status_code == 200
    assert len(client.get("/api/clients").json()) == 2


def test_a_project_links_to_a_client(client, tmp_path):
    import dataclasses

    from spaternum.projects import files

    settings = client.app.state.settings
    client.app.state.settings = dataclasses.replace(settings, data_dir=tmp_path)
    files.install_template(tmp_path)
    try:
        acme = new_client(client, "Acme")
        project = client.post("/api/projects", json={"name": "site"}).json()
        url = f"/api/projects/{project['id']}"

        linked = client.patch(url, json={"client_id": acme["id"]}).json()
        assert linked["client_id"] == acme["id"]
        assert client.patch(url, json={"status": "paused"}).json()["client_id"] == acme["id"]  # kept
        assert client.patch(url, json={"client_id": str(uuid.uuid4())}).status_code == 422
        assert client.patch(url, json={"client_id": None}).json()["client_id"] is None
    finally:
        client.app.state.settings = settings
