"""The project watcher (planning/specs/projects_spec.md, Live updates).

Every INTERVAL seconds, reads each active project's HEAD commit from git's ref files (no git process per check).
When one moves, lists the paths changed between the two commits and sends one files event on the stream. After the
projects, the AI library (DATA_DIR/ai/) is checked the same way under the key "ai". This
covers saves through the API and pushes from the PC alike. The first time a project is seen, its HEAD is only
recorded. Runs in a thread of its own; errors are logged per project and never stop it.
"""

import logging
import subprocess
import threading
from collections.abc import Callable
from pathlib import Path
from uuid import UUID

from psycopg import OperationalError
from psycopg_pool import ConnectionPool, PoolTimeout

from spaternum import live
from spaternum.projects import files

log = logging.getLogger("spaternum.watcher")

AI = "ai"  # the AI library's key in heads/errors and its "project" in files events (ai-menu_spec.md)

INTERVAL = 2.0  # seconds between checks; read before each wait, so tests can shorten it


def read_head(repo: Path) -> str | None:
    """The commit HEAD points to, from .git's files: HEAD, then the loose ref, then packed-refs.
    None for a repo with no commit yet. Raises OSError if the repo isn't there."""
    git_dir = repo / ".git"
    head = (git_dir / "HEAD").read_text().strip()
    if not head.startswith("ref: "):
        return head or None  # detached: HEAD holds the commit itself
    ref = head[len("ref: "):]
    loose = git_dir / ref
    if loose.is_file():
        return loose.read_text().strip() or None
    packed = git_dir / "packed-refs"
    if packed.is_file():
        for line in packed.read_text().splitlines():
            parts = line.split(" ", 1)
            if len(parts) == 2 and parts[1] == ref and not line.startswith(("#", "^")):
                return parts[0]
    return None


def changed_paths(repo: Path, old: str | None, new: str) -> list[str]:
    """Paths changed from old to new (all files of new if there was no commit before)."""
    if old is None:
        args = ["ls-tree", "-r", "--name-only", new]
    else:
        args = ["diff", "--name-only", old, new]
    out = subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True, text=True).stdout
    return [line for line in out.splitlines() if line]


class Watcher:
    def __init__(self, pool: ConnectionPool, data_dir: Callable[[], Path]):
        self.pool = pool
        self.data_dir = data_dir  # asked each round: tests point the app at a temporary folder
        self.heads: dict[UUID | str, str | None] = {}  # project id, or AI
        self.errors: dict[UUID | str, str] = {}  # last error logged per project, so one problem isn't logged every round
        self.stop_event = threading.Event()
        self.thread = threading.Thread(target=self.run, name="project-watcher", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.stop_event.set()
        self.thread.join(timeout=10)

    def run(self) -> None:
        while not self.stop_event.is_set():
            try:
                self.check()
            except (OperationalError, PoolTimeout) as exc:  # database down: try again next round
                log.warning("project watcher: database unavailable: %s", exc)
            except Exception:
                log.exception("project watcher round failed")
            self.stop_event.wait(INTERVAL)

    def active_projects(self) -> dict[UUID, str]:
        with self.pool.connection(timeout=5) as conn:
            rows = conn.execute("SELECT id, folder FROM projects WHERE archived_at IS NULL").fetchall()
        return {r["id"]: r["folder"] for r in rows}

    def check(self) -> None:
        """One round: every active project's HEAD; an event for each that moved."""
        projects = self.active_projects()
        for gone in set(self.heads) - set(projects) - {AI}:  # archived meanwhile; the AI library never is
            self.heads.pop(gone, None)
            self.errors.pop(gone, None)
        root = files.projects_dir(self.data_dir())
        for id, folder in projects.items():
            if self.stop_event.is_set():
                return
            self.check_logged(id, root / folder, f"{folder} ({id})")
        if not self.stop_event.is_set():
            self.check_logged(AI, files.ai_dir(self.data_dir()), "the AI library")  # ai-menu/01-server_spec.md

    def check_logged(self, id: UUID | str, repo: Path, label: str) -> None:
        """check_one, its error logged once per problem (not every round) and never stopping the round."""
        try:
            self.check_one(id, repo)
            self.errors.pop(id, None)
        except Exception as exc:
            message = f"{type(exc).__name__}: {exc}"
            if self.errors.get(id) != message:
                log.warning("project watcher: %s skipped: %s", label, message)
                self.errors[id] = message

    def check_one(self, id: UUID | str, repo: Path) -> None:
        head = read_head(repo)
        if id not in self.heads:
            self.heads[id] = head  # first sight: only record
            return
        old = self.heads[id]
        if head == old or head is None:
            return
        try:
            paths = changed_paths(repo, old, head)
        except subprocess.CalledProcessError as exc:  # e.g. the old commit is gone after a force push and gc
            self.heads[id] = head  # don't retry a diff that can't work
            raise RuntimeError(f"git diff failed: {exc.stderr.strip()}") from exc
        live.notify_now(self.pool, live.files_event(id, paths))
        self.heads[id] = head  # only once sent, so a failed send is tried again next round
        log.info("project watcher: %s moved, %d paths", repo.name, len(paths))
