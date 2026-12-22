"""Board module (agile dashboard): one kanban board per project, cards with their move history, comments and
features. Online only. Spec: planning/specs/agile-dashboard_spec.md (split in planning/specs/agile-dashboard/).

Public functions for other modules (the archive module): list_archived(conn), restore(conn, id).
The MCP endpoint (board/mcp.py) is imported by main.py on its own, so a broken MCP install leaves the board working.
"""

from spaternum.board.archive import list_archived, restore
from spaternum.board.routes import router

__all__ = ["router", "list_archived", "restore"]
