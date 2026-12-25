"""Projects module: project rows, their files on disk, archive and restore. Online only.
Spec: planning/specs/projects_spec.md

Public functions for other modules: list_archived(conn), restore(conn, id) (the archive module);
get(conn, id), list_projects(conn), ids_by_folder(conn, folders) (the board: names and ids, only active projects);
names(conn, ids) (money's CSV files, archived projects too).
"""

from spaternum.projects.data import get, ids_by_folder, list_archived, list_projects, names, restore
from spaternum.projects.ai import router as ai_router
from spaternum.projects.routes import router

__all__ = ["router", "ai_router", "list_archived", "restore", "get", "list_projects", "names", "ids_by_folder"]
