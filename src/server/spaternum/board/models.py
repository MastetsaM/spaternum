"""The shapes of the board API (planning/specs/agile-dashboard/00-contract_spec.md, API). Final: the tracks and the
client code against them."""

import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, StringConstraints, field_validator, model_validator

Column = Literal["backlog", "analysis", "ready", "in_progress", "review", "done"]
COLUMNS: tuple[str, ...] = Column.__args__  # board order

Text1 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


def _day_only(value):
    """Dates only, "YYYY-MM-DD": a datetime string or a number is refused (422), not cut to a date."""
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return value
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    raise ValueError("a date is written YYYY-MM-DD")


Day = Annotated[date, BeforeValidator(_day_only)]


class Card(BaseModel):
    id: UUID
    project_id: UUID
    project_name: str
    title: str
    description: str  # Markdown
    column: Column
    blocked: bool
    blocked_reason: str
    due_date: date | None
    feature_id: UUID | None
    comment_count: int
    step_days: int  # whole days in the current column
    total_days: int  # whole days since creation, without the time in Done
    created_at: datetime
    updated_at: datetime


class Comment(BaseModel):
    id: UUID
    card_id: UUID
    body: str  # Markdown
    created_at: datetime
    updated_at: datetime
    edited_at: datetime | None  # set when the body changed after posting


class CardDetail(Card):
    comments: list[Comment]  # oldest first


class Feature(BaseModel):
    id: UUID
    project_id: UUID
    name: str
    spec_path: str | None  # path inside the project
    created_at: datetime
    updated_at: datetime


def _spec_path(value: str | None) -> str | None:
    """Stripped; an empty path means none."""
    if value is None:
        return None
    return value.strip() or None


def _not_null(model: BaseModel, *names: str) -> None:
    """Fields that may be left out but not sent as null."""
    for name in names:
        if name in model.model_fields_set and getattr(model, name) is None:
            raise ValueError(f"{name} can't be null")


class NewCard(BaseModel):
    title: Text1
    description: str = ""
    column: Column = "backlog"
    due_date: Day | None = None
    feature_id: UUID | None = None
    blocked: bool = False
    blocked_reason: str = ""


class CardChange(BaseModel):
    """Only the fields sent change; due_date and feature_id sent as null clear them."""

    title: Text1 | None = None
    description: str | None = None
    due_date: Day | None = None
    feature_id: UUID | None = None
    blocked: bool | None = None
    blocked_reason: str | None = None

    @model_validator(mode="after")
    def nullable_only_where_it_clears(self):
        _not_null(self, "title", "description", "blocked", "blocked_reason")
        return self


class CardMove(BaseModel):
    column: Column


class NewComment(BaseModel):
    """A new comment, and also the shape of a comment edit."""

    body: Text1


class NewFeature(BaseModel):
    name: Text1
    spec_path: str | None = None

    _clean_spec = field_validator("spec_path")(_spec_path)


class FeatureChange(BaseModel):
    """Only the fields sent change; spec_path sent as null (or empty) clears it."""

    name: Text1 | None = None
    spec_path: str | None = None

    _clean_spec = field_validator("spec_path")(_spec_path)

    @model_validator(mode="after")
    def name_not_null(self):
        _not_null(self, "name")
        return self


class BoardArchived(BaseModel):
    status: Literal["archived"]
