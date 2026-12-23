"""The /api/ai routes: the AI library (DATA_DIR/ai/, a git repo) read and edited like a project, its new agents and
skills, and the PC's main chats (planning/specs/ai-menu_spec.md; shapes fixed in ai-menu/00-contract_spec.md).

Not a row in `projects`: it has its own paths, is "ai" in live events and client keys, and "_ai" on the PC. It lives
in the projects module because it shares files.py, the in-memory chat report (routes.chat_reports) and the watcher.
Online only.

The file routes and creates need no database (there is no row to look up): they work with Postgres down. Every git
write in the library (save or create) runs under library.lock.
"""

import logging
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from spaternum.projects import files, library
from spaternum.projects.models import AiChatLinks, LibraryItem, MainChatAsked, NewLibraryItem, Saved, TreeEntry
from spaternum.projects.routes import MAX_EDIT, MEDIA_TYPES, TEXT_BODY, chat_reports

log = logging.getLogger("spaternum.ai")

router = APIRouter(prefix="/ai")

NO_LIBRARY = "The AI library isn't set up on the server (files/ai/)."
OUTSIDE = "path outside the AI library"


def library_root(request: Request) -> Path:
    """DATA_DIR/ai/, or the no-library 404. It must be its own git repo (ai/.git): without one, git would walk up and
    commit into whatever repo sits above DATA_DIR."""
    root = files.ai_dir(request.app.state.settings.data_dir)
    if not root.is_dir() or not (root / ".git").exists():
        raise HTTPException(404, NO_LIBRARY)
    return root


def find(root: Path, path: str) -> Path | None:
    """The file at path in the library, or None. 400 for a path that leaves it, reaches .git/, holds a NUL byte, or
    that the OS can't take (too long)."""
    if not path or "\0" in path:
        raise HTTPException(400, OUTSIDE if path else "the path is empty")
    try:
        return files.read_at(root, path)
    except files.OutsideProject:
        raise HTTPException(400, OUTSIDE)
    except (OSError, ValueError) as e:
        raise HTTPException(400, f"unusable path: {e}")


@router.get("/tree", response_model=list[TreeEntry])
def tree(request: Request):
    """Every file and folder in the library, .git/ left out. 404 when the server has no ai/ folder."""
    return files.tree_at(library_root(request))


@router.get(
    "/file",
    response_class=FileResponse,
    responses={200: {"content": {t: {"schema": {"type": "string", "format": "binary"}} for t in [*MEDIA_TYPES.values(), "application/octet-stream"]}}},
)
def read_file(path: str, request: Request):
    """One file's bytes, with X-Version and Cache-Control: no-store, as a project file. 400 path outside, 404."""
    file = find(library_root(request), path)
    if file is None:
        raise HTTPException(404, "no such file")
    return FileResponse(
        file,
        media_type=MEDIA_TYPES.get(file.suffix, "application/octet-stream"),
        headers={"X-Version": files.version(file), "Cache-Control": "no-store"},  # no-store: see routes.read_file
    )


def save(root: Path, path: str, body: bytes, base: str) -> str:
    find(root, path)  # the path checks, with their 400s, before the lock
    with library.lock:
        return files.write_at(root, path, body, base)


@router.put("/file", response_model=Saved, openapi_extra=TEXT_BODY)
async def save_file(path: str, base: str, request: Request):
    """An edited file, saved and committed ("Edit <path>") unless it changed since `base`: 409. 400, 404, 413 over 4 MB."""
    root = library_root(request)
    body = await request.body()
    if len(body) > MAX_EDIT:
        raise HTTPException(413, "the file is bigger than 4 MB")
    try:
        new = await run_in_threadpool(save, root, path, body, base)
    except files.OutsideProject:
        raise HTTPException(400, OUTSIDE)
    except FileNotFoundError:
        raise HTTPException(404, "no such file")
    except files.Changed as e:
        device = "phone" if "Android" in request.headers.get("user-agent", "") else "PC"
        log.warning("save refused in the AI library from the %s: %s", device, e)  # both versions: a stale device shows
        raise HTTPException(409, "the file changed since you opened it")
    except subprocess.CalledProcessError as e:
        message = (e.stderr or b"").decode(errors="replace").strip() or str(e)
        log.error("AI library: saved %s but couldn't commit it: %s", path, message)
        raise HTTPException(500, f"Couldn't commit the edit: {message}")
    log.info("edited %s in the AI library", path)
    return {"version": new}


def main_order(session: str) -> int:
    """spaternum-_ai is 1, spaternum-_ai_<n> is n: AI first, then by number."""
    _, _, n = session.removeprefix("spaternum-_ai").partition("_")
    return int(n) if n else 1


@router.get("/chats", response_model=AiChatLinks)
def chats():
    """The main chats in the PC's last report, AI first, then by number."""
    main = sorted(chat_reports["main"], key=lambda c: main_order(c.session))
    return {"reported_at": chat_reports["at"], "chats": [{"session": c.session, "remote": c.remote} for c in main]}


@router.post("/chats/new", response_model=MainChatAsked)
def ask_new_chat():
    """The phone asks the PC for a new main chat: the PC's next report is answered start_main: true."""
    chat_reports["start_main"] = True
    return {"status": "asked"}


def new_item(request: Request, kind: library.Kind, item: NewLibraryItem) -> dict:
    root = library_root(request)
    try:
        name = library.check_name(item.name)
    except library.BadName as e:
        raise HTTPException(422, str(e))
    try:
        path, version = library.create_item(root, kind, name)
    except library.Taken as e:
        raise HTTPException(409, str(e))
    except library.NotAFolder as e:
        raise HTTPException(409, str(e))
    except library.CommitFailed as e:
        log.error("AI library: new %s %s not committed: %s", kind, name, e)
        raise HTTPException(500, f"Couldn't commit the new file: {e}")
    log.info("new %s %s in the AI library", kind, name)
    return {"path": path, "version": version}


@router.post("/agents", response_model=LibraryItem, status_code=201)
def new_agent(item: NewLibraryItem, request: Request):
    """agents/<name>.md from the template, committed. 409 taken, 422 bad name (with the reason), 404 no library."""
    return new_item(request, "agent", item)


@router.post("/skills", response_model=LibraryItem, status_code=201)
def new_skill(item: NewLibraryItem, request: Request):
    """skills/<name>/SKILL.md from the template, committed. 409 taken, 422 bad name (with the reason), 404 no library."""
    return new_item(request, "skill", item)
