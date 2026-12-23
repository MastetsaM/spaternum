"""The /api/projects routes (planning/specs/projects_spec.md, API). Online only: no sync."""

import logging
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from psycopg import Connection, OperationalError
from psycopg_pool import PoolTimeout
from starlette.concurrency import run_in_threadpool

from spaternum import clients, live
from spaternum.db import get_conn
from spaternum.projects import data, files
from spaternum.projects.models import (
    Archived,
    ChatLinks,
    ChatReport,
    ChatReported,
    ChatReports,
    NewProject,
    Project,
    ProjectChange,
    Saved,
    TreeEntry,
)

log = logging.getLogger("spaternum.projects")

router = APIRouter(prefix="/projects")

MEDIA_TYPES = {".md": "text/markdown", ".pdf": "application/pdf"}


def found(project: dict | None) -> dict:
    if project is None:
        raise HTTPException(404, "no such project")
    return project


@router.get("", response_model=list[Project])
def list_projects(conn: Connection = Depends(get_conn)):
    return data.list_projects(conn)


@router.post("", response_model=Project, status_code=201)
def create(new: NewProject, request: Request, conn: Connection = Depends(get_conn)):
    try:
        project = data.create(conn, new.name, new.description)
    except data.FolderTaken as e:
        raise HTTPException(409, str(e))
    # If the files can't be made, the error rolls back the row too (one transaction per request).
    try:
        files.create(request.app.state.settings.data_dir, project["folder"], new.name, new.description)
    except FileExistsError as e:
        conn.rollback()
        raise HTTPException(409, str(e))
    log.info("created project %s (%s)", project["id"], project["folder"])
    return project


MAX_UPLOAD = 1024**3  # 1 GB
BINARY = {"schema": {"type": "string", "format": "binary"}}
# The body is the raw zip or git bundle, read as a stream, so it's described by hand for the schema
IMPORT_BODY = {"requestBody": {"required": True, "content": {"application/zip": BINARY, "application/x-git-bundle": BINARY}}}


@router.post("/import", response_model=Project, status_code=201, openapi_extra=IMPORT_BODY)
async def import_project(request: Request, name: str, kind: Literal["zip", "bundle"], description: str = ""):
    """A new project from a zip (one commit) or a git bundle (history kept), as-is, no template."""
    name, description = name.strip(), description.strip()
    if not name:
        raise HTTPException(422, "the name is empty")
    data_dir = request.app.state.settings.data_dir
    upload = files.projects_dir(data_dir) / f".import-{uuid.uuid4().hex}.part"
    upload.parent.mkdir(parents=True, exist_ok=True)
    try:
        size = 0
        with open(upload, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_UPLOAD:
                    raise HTTPException(413, "the upload is bigger than 1 GB")
                f.write(chunk)
        project = await run_in_threadpool(
            make_imported, request.app.state.pool, data_dir, upload, kind, name, description
        )
    finally:
        upload.unlink(missing_ok=True)
    log.info("imported project %s (%s) from a %s of %d bytes", project["id"], project["folder"], kind, size)
    return project


def make_imported(pool, data_dir: Path, upload: Path, kind: str, name: str, description: str) -> dict:
    # One transaction: if the files can't be made, the row isn't kept either.
    with pool.connection() as conn:
        try:
            project = data.create(conn, name, description)
            if kind == "zip":
                files.import_zip(data_dir, project["folder"], name, upload)
            else:
                files.import_bundle(data_dir, project["folder"], upload)
        except data.FolderTaken as e:
            raise HTTPException(409, str(e))
        except FileExistsError as e:
            raise HTTPException(409, str(e))
        except files.BadImport as e:
            raise HTTPException(400, str(e))
        return project


# The PC's running chats, as it last reported them, and the projects the phone asked a new chat for (projects_spec.md,
# Phone). Kept in memory: the PC reports every 10 seconds while its app runs, so after a restart the list is back
# within that time. One worker, one copy.
# main / start_main: the AI library's main chats and the phone's ask for one (ai-menu_spec.md; projects/ai.py).
chat_reports: dict = {"at": None, "chats": [], "start": {}, "main": [], "start_main": False}  # start: folder → name


def changed_folders(old: list[ChatReport], new: list[ChatReport]) -> set[str]:
    """The folders whose running chats differ between two reports: a chat added or ended, or its Remote Control
    session changed."""
    def keys(chats: list[ChatReport]) -> set[tuple[str, str, str]]:
        return {(c.folder, c.session, c.remote) for c in chats}

    return {folder for folder, _, _ in keys(old) ^ keys(new)}


@router.put("/chats", response_model=ChatReported)
def report_chats(reports: ChatReports, request: Request):
    """The PC's whole list of running chats, replacing the last one. Answers the projects the phone asked a new chat
    for since the last report, with their names for the chat's Remote Control title; the PC starts them. Every
    project whose chats changed gets a chats event on the stream, so the phone's icon row updates by itself (the
    first report after a server start counts as a change for every folder in it)."""
    changed = changed_folders(chat_reports["chats"], reports.chats)
    # The main chats (ai-menu/01-server_spec.md): one chats event for "ai" when one was added, ended or its remote changed
    main_changed = {(c.session, c.remote) for c in chat_reports["main"]} != {(c.session, c.remote) for c in reports.main}
    chat_reports["at"] = datetime.now(UTC)
    chat_reports["chats"] = reports.chats
    chat_reports["main"] = reports.main
    if changed or main_changed:
        # Only the events need the database: with Postgres down the report still counts, the phone just isn't told
        try:
            with request.app.state.pool.connection(timeout=2) as conn:
                if changed:
                    for project in data.ids_by_folder(conn, sorted(changed)).values():
                        live.notify(conn, live.chats_event(project))
                if main_changed:
                    live.notify(conn, live.chats_event("ai"))
        except (PoolTimeout, OperationalError) as e:
            log.warning("chats changed, but no event sent: %s", e)
    start, chat_reports["start"] = chat_reports["start"], {}
    start_main, chat_reports["start_main"] = chat_reports["start_main"], False  # the phone's ask, answered once
    return {
        "status": "reported",
        "start": [{"folder": f, "name": n} for f, n in sorted(start.items())],
        "start_main": start_main,
    }


@router.post("/{id}/chats/new", response_model=Archived)
def ask_new_chat(id: UUID, conn: Connection = Depends(get_conn)):
    """The phone asks the PC for a new chat in this project; it shows up in the chats once the PC has started it."""
    project = found(data.get(conn, id))
    chat_reports["start"][project["folder"]] = project["name"]
    return {"status": "asked"}


def chat_order(session: str) -> int:
    _, _, n = session.partition("_")
    return int(n) if n else 1


@router.get("/{id}/chats", response_model=ChatLinks)
def chats(id: UUID, conn: Connection = Depends(get_conn)):
    """This project's chats running on the PC, for the phone to open in the Claude app."""
    folder = found(data.get(conn, id))["folder"]
    mine = sorted((c for c in chat_reports["chats"] if c.folder == folder), key=lambda c: chat_order(c.session))
    return {"reported_at": chat_reports["at"], "chats": [{"session": c.session, "remote": c.remote} for c in mine]}


@router.get("/{id}", response_model=Project)
def get(id: UUID, conn: Connection = Depends(get_conn)):
    return found(data.get(conn, id))


@router.patch("/{id}", response_model=Project)
def change(id: UUID, fields: ProjectChange, conn: Connection = Depends(get_conn)):
    changes = fields.model_dump(exclude_unset=True)
    if changes.get("client_id") is not None and clients.get(conn, changes["client_id"]) is None:
        raise HTTPException(422, "no such client")
    return found(data.change(conn, id, changes))


@router.post("/{id}/archive", response_model=Archived)
def archive(id: UUID, conn: Connection = Depends(get_conn)):
    if not data.archive(conn, id):
        raise HTTPException(404, "no such project, or already archived")
    log.info("archived project %s", id)
    return {"status": "archived"}


@router.get("/{id}/tree", response_model=list[TreeEntry])
def tree(id: UUID, request: Request, conn: Connection = Depends(get_conn)):
    project = found(data.get(conn, id))
    return files.tree(request.app.state.settings.data_dir, project["folder"])


@router.get(
    "/{id}/file",
    response_class=FileResponse,
    responses={200: {"content": {t: {"schema": {"type": "string", "format": "binary"}} for t in [*MEDIA_TYPES.values(), "application/octet-stream"]}}},
)
def read_file(id: UUID, path: str, request: Request, conn: Connection = Depends(get_conn)):
    project = found(data.get(conn, id))
    try:
        file = files.read(request.app.state.settings.data_dir, project["folder"], path)
    except files.OutsideProject:
        raise HTTPException(400, "path outside the project")
    if file is None:
        raise HTTPException(404, "no such file")
    return FileResponse(
        file,
        media_type=MEDIA_TYPES.get(file.suffix, "application/octet-stream"),
        # no-store: FileResponse sends Last-Modified, and without this a webview may reuse an old copy for hours
        # instead of asking, so a reread after another device's save showed the old file (found 2026-12-22)
        headers={"X-Version": files.version(file), "Cache-Control": "no-store"},
    )


MAX_EDIT = 4 * 1024 * 1024
TEXT_BODY = {"requestBody": {"required": True, "content": {"text/plain": {"schema": {"type": "string"}}}}}


@router.put("/{id}/file", response_model=Saved, openapi_extra=TEXT_BODY)
async def save_file(id: UUID, path: str, base: str, request: Request):
    """An edited file (projects_spec.md, Editing): saved and committed, unless it changed since `base`, the
    X-Version the reader got with it."""
    body = await request.body()
    if len(body) > MAX_EDIT:
        raise HTTPException(413, "the file is bigger than 4 MB")
    with request.app.state.pool.connection() as conn:
        project = found(data.get(conn, id))
    try:
        new = await run_in_threadpool(files.write, request.app.state.settings.data_dir, project["folder"], path, body, base)
    except files.OutsideProject:
        raise HTTPException(400, "path outside the project")
    except FileNotFoundError:
        raise HTTPException(404, "no such file")
    except files.Changed as e:
        device = "phone" if "Android" in request.headers.get("user-agent", "") else "PC"
        log.warning("save refused in project %s from the %s: %s", id, device, e)  # both versions: a stale device shows
        raise HTTPException(409, "the file changed since you opened it")
    log.info("edited %s in project %s", path, id)
    return {"version": new}
