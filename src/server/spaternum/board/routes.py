"""The /api/board routes (planning/specs/agile-dashboard/00-contract_spec.md, API). Online only: no sync.
Thin: every rule is in data.py, which the MCP tools call too."""

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection

from spaternum.board import data
from spaternum.board.models import (
    BoardArchived,
    Card,
    CardChange,
    CardDetail,
    CardMove,
    Comment,
    Feature,
    FeatureChange,
    NewCard,
    NewComment,
    NewFeature,
)
from spaternum.db import get_conn

log = logging.getLogger("spaternum.board")

router = APIRouter(prefix="/board")


def found[T](value: T | None, what: str) -> T:
    if value is None:
        raise HTTPException(404, f"no such {what}")
    return value


def checked(call, *args):
    """Runs a data function, turning its rule errors into 422 / 409 with the message as the detail."""
    try:
        return call(*args)
    except data.Invalid as e:
        raise HTTPException(422, str(e))
    except data.Taken as e:
        raise HTTPException(409, str(e))


# ---- Cards --------------------------------------------------------------------------------------------------


@router.get("/projects/{project_id}/cards", response_model=list[Card])
def list_cards(project_id: UUID, feature: UUID | None = None, conn: Connection = Depends(get_conn)):
    """The project's cards on the board, in board order; `feature` filters by one feature."""
    return found(data.list_cards(conn, project_id, feature), "project")


@router.get("/cards", response_model=list[Card])
def list_all_cards(project: UUID | None = None, feature: UUID | None = None, conn: Connection = Depends(get_conn)):
    """All boards: the cards of every active project; both filters optional."""
    return data.list_all_cards(conn, project, feature)


@router.post("/projects/{project_id}/cards", response_model=Card, status_code=201)
def create_card(project_id: UUID, new: NewCard, conn: Connection = Depends(get_conn)):
    card = found(checked(data.create_card, conn, project_id, new.model_dump()), "project")
    log.info("created card %s in project %s", card["id"], project_id)
    return card


@router.get("/cards/{id}", response_model=CardDetail)
def get_card(id: UUID, conn: Connection = Depends(get_conn)):
    return found(data.get_card(conn, id), "card")


@router.patch("/cards/{id}", response_model=Card)
def change_card(id: UUID, fields: CardChange, conn: Connection = Depends(get_conn)):
    return found(checked(data.change_card, conn, id, fields.model_dump(exclude_unset=True)), "card")


@router.post("/cards/{id}/move", response_model=Card)
def move_card(id: UUID, move: CardMove, conn: Connection = Depends(get_conn)):
    return found(checked(data.move_card, conn, id, move.column), "card")


@router.post("/cards/{id}/archive", response_model=BoardArchived)
def archive_card(id: UUID, conn: Connection = Depends(get_conn)):
    archived = found(data.archive_card(conn, id), "card")
    log.info("archived card %s", id)
    return archived


# ---- Comments -----------------------------------------------------------------------------------------------


@router.post("/cards/{id}/comments", response_model=Comment, status_code=201)
def add_comment(id: UUID, new: NewComment, conn: Connection = Depends(get_conn)):
    return found(checked(data.add_comment, conn, id, new.body), "card")


@router.patch("/comments/{id}", response_model=Comment)
def edit_comment(id: UUID, change: NewComment, conn: Connection = Depends(get_conn)):
    return found(checked(data.edit_comment, conn, id, change.body), "comment")


# ---- Features -----------------------------------------------------------------------------------------------


@router.get("/projects/{project_id}/features", response_model=list[Feature])
def list_features(project_id: UUID, conn: Connection = Depends(get_conn)):
    """The project's features, by name."""
    return found(data.list_features(conn, project_id), "project")


@router.post("/projects/{project_id}/features", response_model=Feature, status_code=201)
def create_feature(project_id: UUID, new: NewFeature, conn: Connection = Depends(get_conn)):
    return found(checked(data.create_feature, conn, project_id, new.name, new.spec_path), "project")


@router.patch("/features/{id}", response_model=Feature)
def change_feature(id: UUID, fields: FeatureChange, conn: Connection = Depends(get_conn)):
    return found(checked(data.change_feature, conn, id, fields.model_dump(exclude_unset=True)), "feature")
