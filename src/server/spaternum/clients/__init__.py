"""Clients module, minimal: name and notes, so projects can be linked to one. Online only.
Spec: planning/specs/clients_spec.md

Public functions for other modules: get(conn, id) (projects checks a client exists), names(conn, ids) (money's
CSV files, archived clients too), and for the archive module list_archived(conn), restore(conn, id).
"""

from spaternum.clients.data import get, list_archived, names, restore
from spaternum.clients.routes import router

__all__ = ["router", "get", "names", "list_archived", "restore"]
