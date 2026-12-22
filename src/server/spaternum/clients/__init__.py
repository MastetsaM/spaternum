"""Clients module, minimal: name and notes, so projects can be linked to one. Online only.
Spec: planning/specs/clients_spec.md

Public functions for other modules: get(conn, id) (projects checks a client exists), and for the
archive module list_archived(conn), restore(conn, id).
"""

from spaternum.clients.data import get, list_archived, restore
from spaternum.clients.routes import router

__all__ = ["router", "get", "list_archived", "restore"]
