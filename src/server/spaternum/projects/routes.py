"""The /api/projects routes (planning/specs/projects_spec.md, API). Online only: no sync."""

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from psycopg import Connection

from spaternum.db import get_conn
from spaternum.projects import data, files
from spaternum.projects.models import Archived, NewProject, Project, ProjectChange, TreeEntry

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


@router.get("/{id}", response_model=Project)
def get(id: UUID, conn: Connection = Depends(get_conn)):
    return found(data.get(conn, id))


@router.patch("/{id}", response_model=Project)
def change(id: UUID, fields: ProjectChange, conn: Connection = Depends(get_conn)):
    return found(data.change(conn, id, fields.model_dump(exclude_unset=True)))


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
    return FileResponse(file, media_type=MEDIA_TYPES.get(file.suffix, "application/octet-stream"))
