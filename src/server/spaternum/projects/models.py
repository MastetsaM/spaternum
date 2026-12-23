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
    client_id: UUID | None = None  # sent as null: no client


class TreeEntry(BaseModel):
    path: str  # relative to the project folder, with /
    kind: Literal["file", "folder"]


class Saved(BaseModel):
    version: str  # the file's new X-Version


class Archived(BaseModel):
    """Also the answer when the phone asks for a new chat: {"status": "asked"}."""

    status: str


Folder = Annotated[str, StringConstraints(pattern=r"^[a-z0-9-]+$")]
Session = Annotated[str, StringConstraints(pattern=r"^spaternum-[a-z0-9-]+(_[0-9]+)?$")]
Remote = Annotated[str, StringConstraints(pattern=r"^session_[A-Za-z0-9]+$")]


class ChatReport(BaseModel):
    """One chat running on the PC, with its Remote Control session."""

    folder: Folder
    session: Session  # the tmux session: spaternum-<folder>, then spaternum-<folder>_2 and on
    remote: Remote  # opens as https://claude.ai/code/<remote>


# The AI library's main chats (ai-menu_spec.md): tmux sessions spaternum-_ai, spaternum-_ai_2 and on. The folder `_ai`
# can't be a project's ([a-z0-9-]+), so a main chat never passes as a project chat, nor one the other way.
# The number has at most 4 digits: the list is sorted by it, and Python's int() refuses over 4300 digits, so an
# unbounded one could make every GET /api/ai/chats a 500. A longer one is refused with the report (422).
MainSession = Annotated[str, StringConstraints(pattern=r"^spaternum-_ai(_[0-9]{1,4})?$")]


class MainChat(BaseModel):
    """One main chat running on the PC, in its ai/ clone, with its Remote Control session."""

    session: MainSession
    remote: Remote


class ChatReports(BaseModel):
    chats: list[ChatReport]
    main: list[MainChat] = []  # left out by an older PC app


class ChatToStart(BaseModel):
    folder: str
    name: str  # the project's, for the chat's Remote Control title


class ChatReported(BaseModel):
    status: str
    start: list[ChatToStart]  # the projects the phone asked a new chat for
    start_main: bool = False  # the phone asked for a main chat since the last report; an older PC app ignores it


class ChatLink(BaseModel):
    session: Session
    remote: Remote


class ChatLinks(BaseModel):
    reported_at: datetime | None  # when the PC last reported; None since the server started
    chats: list[ChatLink]


class MainChatAsked(BaseModel):
    """The answer when the phone asks the PC for a new main chat: {"status": "asked"}."""

    status: Literal["asked"]


class AiChatLink(BaseModel):
    session: MainSession
    remote: Remote


class AiChatLinks(BaseModel):
    reported_at: datetime | None  # when the PC last reported; None since the server started
    chats: list[AiChatLink]  # AI first, then by number


class NewLibraryItem(BaseModel):
    """A new agent or skill. The name rule is checked in the route, so the refusal can say why."""

    name: str


class LibraryItem(BaseModel):
    path: str  # agents/<name>.md or skills/<name>/SKILL.md
    version: str  # the new file's X-Version
