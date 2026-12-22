"""Live events (planning/specs/projects_spec.md, Live updates)."""

import json

import psycopg

from conftest import TEST_URL
from spaternum import live


def test_files_event_lists_paths():
    assert json.loads(live.files_event("p1", ["b.md", "a.md"])) == {"type": "files", "project": "p1", "paths": ["a.md", "b.md"]}


def test_files_event_with_many_paths_says_all():
    event = json.loads(live.files_event("p1", [f"f{i}.md" for i in range(live.MAX_PATHS + 1)]))
    assert event == {"type": "files", "project": "p1", "all": True}


def test_files_event_with_long_paths_says_all():
    assert json.loads(live.files_event("p1", ["x" * 7000]))["all"] is True


def test_chats_event():
    assert json.loads(live.chats_event("p1")) == {"type": "chats", "project": "p1"}


def test_board_event():
    assert json.loads(live.board_event("p1")) == {"type": "board", "project": "p1"}


def test_notify_reaches_listeners_on_the_sync_channel():
    with psycopg.connect(TEST_URL, autocommit=True) as listener, psycopg.connect(TEST_URL, autocommit=True) as sender:
        listener.execute("LISTEN sync")
        live.notify(sender, live.chats_event("p1"))
        payloads = [n.payload for n in listener.notifies(timeout=2, stop_after=1)]
    assert payloads == [live.chats_event("p1")]
