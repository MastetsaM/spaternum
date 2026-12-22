"""The /api/clients routes (planning/specs/clients_spec.md). Online only: no sync."""

import logging
from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import BaseModel, StringConstraints

from spaternum.clients import data
from spaternum.db import get_conn

log = logging.getLogger("spaternum.clients")

router = APIRouter(prefix="/clients")

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class Client(BaseModel):
    id: UUID
    name: str
    notes: str
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class NewClient(BaseModel):
    name: Name
    notes: str = ""


class ClientChange(BaseModel):
    """Only the fields sent are changed."""

    name: Name | None = None
    notes: str | None = None


class ClientArchived(BaseModel):
    status: str


def found(client: dict | None) -> dict:
    if client is None:
        raise HTTPException(404, "no such client")
    return client


@router.get("", response_model=list[Client])
def list_clients(conn: Connection = Depends(get_conn)):
    return data.list_clients(conn)


@router.post("", response_model=Client, status_code=201)
def create(new: NewClient, conn: Connection = Depends(get_conn)):
    client = data.create(conn, new.name, new.notes)
    log.info("created client %s", client["id"])
    return client


@router.get("/{id}", response_model=Client)
def get(id: UUID, conn: Connection = Depends(get_conn)):
    return found(data.find(conn, id))


@router.patch("/{id}", response_model=Client)
def change(id: UUID, fields: ClientChange, conn: Connection = Depends(get_conn)):
    return found(data.change(conn, id, fields.model_dump(exclude_unset=True)))


@router.post("/{id}/archive", response_model=ClientArchived)
def archive(id: UUID, conn: Connection = Depends(get_conn)):
    if not data.archive(conn, id):
        raise HTTPException(404, "no such client, or already archived")
    log.info("archived client %s", id)
    return {"status": "archived"}
