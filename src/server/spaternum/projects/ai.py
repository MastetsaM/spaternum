"""The /api/ai routes: the AI library (DATA_DIR/ai/, a git repo) read and edited like a project, its new agents and
skills, and the PC's main chats (planning/specs/ai-menu_spec.md; shapes fixed in ai-menu/00-contract_spec.md).

Not a row in `projects`: it has its own paths, is "ai" in live events and client keys, and "_ai" on the PC. It lives
in the projects module because it shares files.py, the in-memory chat report (routes.chat_reports) and the watcher.
Online only.

Contract stage: every route answers its final shape, but the bodies are stubs (filled by ai-menu/01-server_spec.md).
"""

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from spaternum.projects.models import AiChatLinks, Archived, LibraryItem, NewLibraryItem, Saved, TreeEntry
from spaternum.projects.routes import MEDIA_TYPES, TEXT_BODY, chat_reports

router = APIRouter(prefix="/ai")

NO_LIBRARY = "The AI library isn't set up on the server (files/ai/)."


def no_library():
    raise HTTPException(404, NO_LIBRARY)


@router.get("/tree", response_model=list[TreeEntry])
def tree():
    """Every file and folder in the library, .git/ left out. 404 when the server has no ai/ folder."""
    no_library()


@router.get(
    "/file",
    response_class=FileResponse,
    responses={200: {"content": {t: {"schema": {"type": "string", "format": "binary"}} for t in [*MEDIA_TYPES.values(), "application/octet-stream"]}}},
)
def read_file(path: str):
    """One file's bytes, with X-Version and Cache-Control: no-store, as a project file. 400 path outside, 404."""
    no_library()


@router.put("/file", response_model=Saved, openapi_extra=TEXT_BODY)
def save_file(path: str, base: str):
    """An edited file, saved and committed ("Edit <path>") unless it changed since `base`: 409. 400, 404, 413 over 4 MB."""
    no_library()


@router.get("/chats", response_model=AiChatLinks)
def chats():
    """The main chats in the PC's last report, AI first, then by number."""
    return {"reported_at": chat_reports["at"], "chats": []}


@router.post("/chats/new", response_model=Archived)
def ask_new_chat():
    """The phone asks the PC for a new main chat: the PC's next report is answered start_main: true."""
    return {"status": "asked"}


@router.post("/agents", response_model=LibraryItem, status_code=201)
def new_agent(item: NewLibraryItem):
    """agents/<name>.md from the template, committed. 409 taken, 422 bad name (with the reason), 404 no library."""
    no_library()


@router.post("/skills", response_model=LibraryItem, status_code=201)
def new_skill(item: NewLibraryItem):
    """skills/<name>/SKILL.md from the template, committed. 409 taken, 422 bad name (with the reason), 404 no library."""
    no_library()
