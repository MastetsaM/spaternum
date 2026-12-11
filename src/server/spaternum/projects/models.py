"""The shapes of the projects API (planning/specs/projects_spec.md, API)."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, StringConstraints

Status = Literal["active", "paused", "live", "done"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class Project(BaseModel):
    id: UUID
    name: str
    description: str
    status: Status
    folder: str
    client_id: UUID | None
    created_at: datetime
    updated_at: datetime


class NewProject(BaseModel):
    name: Name
    description: str = ""


class ProjectChange(BaseModel):
    """Only the fields sent are changed."""

    name: Name | None = None
    description: str | None = None
    status: Status | None = None


class TreeEntry(BaseModel):
    path: str  # relative to the project folder, with /
    kind: Literal["file", "folder"]


class Archived(BaseModel):
    status: str
