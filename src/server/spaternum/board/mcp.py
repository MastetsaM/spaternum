"""The board's MCP endpoint for Claude, at /mcp (planning/specs/agile-dashboard/02-mcp_spec.md).

A project's Claude chat reads and changes its own project's board through these tools. Three layers:
- `app(state)`: an ASGI wrapper that checks every request (Claude access on, Claude's token, the project header)
  before handing it to the SDK's session manager, with the project put in the request's scope.
- The tools: each opens one connection (one transaction, committed when the tool returns) and calls the board's
  service functions in data.py with the request's project, so rules, order and live events match the app.
- `_log_calls`: SDK middleware writing one line per tool call, whatever its outcome.

main.py routes /mcp and /mcp/ here unchanged (no Mount, no redirect), so the wrapper dispatches to
`server.session_manager.handle_request`, not to the Starlette app's own route. The MCPServer is built inside app():
every create_app() needs its own session manager, whose run() works once.
"""

import json
import logging
import re
import secrets
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime
from typing import Any
from uuid import UUID

import anyio.to_thread
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import CallToolResult
from psycopg import DataError, OperationalError
from psycopg_pool import PoolTimeout
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

from spaternum import claude, db, projects
from spaternum.board import data
from spaternum.board.models import COLUMNS

log = logging.getLogger("spaternum.mcp")

# The SDK's DNS-rebinding check (Host and Origin allow-lists) is off on purpose. The SDK turns it on for a server
# bound to 127.0.0.1 and then accepts only local Host headers, but `tailscale serve` forwards requests with the Pi's
# Tailscale name (<pi>.<tailnet>.ts.net), which would get 421. The boundary is Tailscale (only Mihail's devices
# reach the server) plus Claude's bearer token, which a rebinding web page can't know; the same reasoning as the
# allow-all CORS in main.py. POST bodies must still be application/json (the SDK checks that regardless).
TRANSPORT_SECURITY = TransportSecuritySettings(enable_dns_rebinding_protection=False)

PROJECT_KEY = "spaternum.project"  # scope key: (project id, folder), set by the auth wrapper for the tools
LOG_TEXT = 200  # long texts are cut to this many characters in the log
LABELS = {
    "backlog": "Backlog", "analysis": "Analysis", "ready": "Ready", "in_progress": "In Progress",
    "review": "Review", "done": "Done",
}  # fmt: skip
COLUMN_HELP = "Columns, in board order: " + ", ".join(f"`{c}` ({LABELS[c]})" for c in COLUMNS) + "."
NO_CARD = "no such card in this project"
OTHER_FEATURE = "the feature belongs to another project"
DB_DOWN = "the database is unavailable, try again later"


# ---- Auth wrapper -------------------------------------------------------------------------------------------


def app(state):
    """The ASGI app main.py routes /mcp and /mcp/ to. `state` is FastAPI's app.state, read at request time."""
    server = _server(state)
    server.streamable_http_app(stateless_http=True, json_response=True, transport_security=TRANSPORT_SECURITY)

    async def refuse(scope, receive, send, status, detail, reason):
        client = scope.get("client") or ("?", 0)
        log.warning("mcp refused (%s): %s from %s", status, reason, client[0])
        await JSONResponse({"detail": detail}, status_code=status)(scope, receive, send)

    async def asgi(scope, receive, send):
        if scope["type"] != "http":
            return
        access = await anyio.to_thread.run_sync(claude.current, state.settings)
        if not access.on:
            return await refuse(scope, receive, send, 403, "Claude access is off", "Claude access is off")
        headers = Headers(scope=scope)
        sent = headers.get("authorization", "").encode()
        if not secrets.compare_digest(sent, f"Bearer {access.token}".encode()):
            return await refuse(scope, receive, send, 401, "bad or missing token", "bad or missing token")
        folder = headers.get("x-spaternum-project", "")
        if not folder:
            detail = "X-Spaternum-Project is missing"
            return await refuse(scope, receive, send, 400, detail, detail)
        try:
            project_id = await anyio.to_thread.run_sync(_project_of, state, folder)
        except (PoolTimeout, OperationalError) as e:
            log.warning("mcp: database unavailable: %s", e)
            return await JSONResponse({"detail": "database unavailable"}, status_code=503)(scope, receive, send)
        if project_id is None:
            return await refuse(scope, receive, send, 404, "no such project", f"no such project {folder!r}")
        await server.session_manager.handle_request({**scope, PROJECT_KEY: (project_id, folder)}, receive, send)

    asgi.server = server
    return asgi


def _project_of(state, folder: str) -> UUID | None:
    """The id of the active project with exactly this folder, or None. A NUL can't be in a folder name (nor be
    sent to Postgres): such a header is an unknown folder (404), not a database error."""
    if "\x00" in folder:
        return None
    with state.pool.connection(timeout=db.TIMEOUT) as conn:
        return projects.ids_by_folder(conn, [folder]).get(folder)


@asynccontextmanager
async def lifespan(mcp_app):
    """Runs the SDK's session manager for the server's whole life."""
    async with mcp_app.server.session_manager.run():
        yield


# ---- Logging ------------------------------------------------------------------------------------------------


def _short(value: Any) -> Any:
    if isinstance(value, str) and len(value) > LOG_TEXT:
        return value[:LOG_TEXT] + "…"
    return value


async def _log_calls(ctx, call_next):
    """SDK middleware: one log line per tool call (including bad arguments and unknown tools), nothing else."""
    if ctx.method != "tools/call":
        return await call_next(ctx)
    params = ctx.params if isinstance(ctx.params, dict) else {}
    tool = params.get("name", "?")
    arguments = params.get("arguments") or {}
    if isinstance(arguments, dict):
        arguments = {k: _short(v) for k, v in arguments.items()}
    request = getattr(ctx, "request", None)
    folder = request.scope.get(PROJECT_KEY, (None, "?"))[1] if request is not None else "?"
    try:
        result = await call_next(ctx)
    except Exception as e:
        log.info("mcp %s %s %s -> error: %s", folder, tool, arguments, _short(str(e)))
        raise
    if isinstance(result, CallToolResult):
        failed, content = result.is_error, result.content
    elif isinstance(result, dict):
        failed, content = result.get("isError", False), result.get("content", [])
    else:
        failed, content = False, []
    if failed:
        texts = [getattr(c, "text", None) or (c.get("text") if isinstance(c, dict) else "") for c in content]
        message = " ".join(t for t in texts if t).removeprefix(f"Error executing tool {tool}: ")
        log.info("mcp %s %s %s -> error: %s", folder, tool, arguments, _short(message))
    else:
        log.info("mcp %s %s %s -> ok", folder, tool, arguments)
    return result


# ---- Helpers for the tools ----------------------------------------------------------------------------------


def _json(value: Any) -> str:
    def default(v):
        if isinstance(v, (date, datetime)):
            return v.isoformat()
        if isinstance(v, UUID):
            return str(v)
        raise TypeError(f"can't send {type(v).__name__}")

    return json.dumps(value, default=default, ensure_ascii=False)


def _id(value: str, missing: str) -> UUID:
    try:
        return uuid.UUID(str(value).strip())
    except ValueError:
        raise ToolError(missing)


def _column(value: str) -> str:
    if value not in COLUMNS:
        raise ToolError(f"unknown column '{value}' — use one of {', '.join(COLUMNS)}")
    return value


def _day(value: str | None) -> date | None:
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value.strip()):
        raise ToolError(f"'{value}' is not a date — write it YYYY-MM-DD")
    try:
        return date.fromisoformat(value.strip())
    except ValueError:
        raise ToolError(f"'{value}' is not a date — write it YYYY-MM-DD")


def _text1(value: str, what: str) -> str:
    value = value.strip()
    if not value:
        raise ToolError(f"the {what} is empty")
    return value


def _found(value):
    if value is None:
        raise ToolError(NO_CARD)
    return value


def _features(conn, project_id: UUID) -> dict[UUID, str]:
    return {f["id"]: f["name"] for f in data.list_features(conn, project_id) or []}


def _card(card: dict, features: dict[UUID, str], detail: bool = True) -> dict:
    """The card as Claude sees it: its feature by id and name, no project fields (it's always this project)."""
    shown = {
        "id": card["id"],
        "title": card["title"],
        "column": card["column"],
        "blocked": card["blocked"],
        "blocked_reason": card["blocked_reason"],
        "due_date": card["due_date"],
        "feature": {"id": card["feature_id"], "name": features.get(card["feature_id"])} if card["feature_id"] else None,
        "step_days": card["step_days"],
        "total_days": card["total_days"],
        "comment_count": card["comment_count"],
    }
    if detail:
        shown = {**shown, "description": card["description"], "created_at": card["created_at"],
                 "updated_at": card["updated_at"]}  # fmt: skip
    return shown


def _comment(comment: dict) -> dict:
    return {k: comment[k] for k in ("id", "card_id", "body", "created_at", "edited_at")}


def _feature(feature: dict) -> dict:
    return {k: feature[k] for k in ("id", "name", "spec_path")}


def _shown_card(conn, project_id: UUID, card: dict | None) -> dict:
    return _card(_found(card), _features(conn, project_id))


# ---- The server and its tools -------------------------------------------------------------------------------


def _server(state) -> MCPServer:
    server = MCPServer(
        "spaternum",
        instructions=(
            "This project's board in Spaternum: its cards (tasks) and features. Every tool works on this project "
            "only. " + COLUMN_HELP + " Dates are YYYY-MM-DD. Archiving is done in the app, not here."
        ),
        middleware=[_log_calls],
    )

    def run(ctx: Context, work):
        """One connection and one transaction for the call; board errors become tool errors."""
        project_id = ctx.request_context.request.scope[PROJECT_KEY][0]
        try:
            with state.pool.connection(timeout=db.TIMEOUT) as conn:
                return _json(work(conn, project_id))
        except data.Invalid as e:
            raise ToolError(str(e))
        except data.Taken as e:
            raise ToolError(str(e))
        except DataError as e:  # a value Postgres refused that data.py's checks didn't catch: still say why
            log.warning("mcp: the database refused a value: %s", e)
            raise ToolError(f"the database refused a value: {e}")
        except (PoolTimeout, OperationalError) as e:
            log.warning("mcp: database unavailable: %s", e)
            raise ToolError(DB_DOWN)

    def change(ctx: Context, id: UUID, fields: dict) -> str:
        return run(ctx, lambda conn, pid: _shown_card(conn, pid, data.change_card(conn, id, fields, pid)))

    @server.tool(description=f"List the board's cards in board order, or one column's. {COLUMN_HELP}")
    def list_cards(ctx: Context, column: str | None = None) -> str:
        if column is not None:
            _column(column)

        def work(conn, project_id):
            cards = data.list_cards(conn, project_id) or []
            features = _features(conn, project_id)
            return [_card(c, features, detail=False) for c in cards if column is None or c["column"] == column]

        return run(ctx, work)

    @server.tool(description="Read one card: its description and its comments, oldest first.")
    def get_card(ctx: Context, card_id: str) -> str:
        id = _id(card_id, NO_CARD)

        def work(conn, project_id):
            card = _found(data.get_card(conn, id, project_id))
            return {**_card(card, _features(conn, project_id)), "comments": [_comment(m) for m in card["comments"]]}

        return run(ctx, work)

    @server.tool(
        description=f"Create a card (in `backlog` unless a column is given). {COLUMN_HELP} "
        "due_date is YYYY-MM-DD; feature_id is one of this project's features (list_features)."
    )
    def create_card(
        ctx: Context,
        title: str,
        description: str = "",
        column: str = "backlog",
        due_date: str | None = None,
        feature_id: str | None = None,
    ) -> str:
        new = {"title": _text1(title, "title"), "description": description, "column": _column(column),
               "due_date": _day(due_date)}  # fmt: skip
        if feature_id is not None:
            new["feature_id"] = _id(feature_id, OTHER_FEATURE)

        def work(conn, project_id):
            card = data.create_card(conn, project_id, new)
            if card is None:
                raise ToolError("no such project")
            return _shown_card(conn, project_id, card)

        return run(ctx, work)

    @server.tool(description=f"Move a card to another column. {COLUMN_HELP}")
    def move_card(ctx: Context, card_id: str, column: str) -> str:
        id, column = _id(card_id, NO_CARD), _column(column)
        return run(ctx, lambda conn, pid: _shown_card(conn, pid, data.move_card(conn, id, column, pid)))

    @server.tool(description="Mark a card blocked (with an optional reason) or unblocked. It stays in its column.")
    def set_blocked(ctx: Context, card_id: str, blocked: bool, reason: str | None = None) -> str:
        id = _id(card_id, NO_CARD)
        fields = {"blocked": blocked, "blocked_reason": (reason or "").strip()}  # a reason with false: refused, as REST
        return change(ctx, id, fields)

    @server.tool(description="Set a card's due date (YYYY-MM-DD), or clear it with null.")
    def set_due_date(ctx: Context, card_id: str, due_date: str | None) -> str:
        id, fields = _id(card_id, NO_CARD), {"due_date": _day(due_date)}
        return change(ctx, id, fields)

    @server.tool(description="Change a card's title and/or description (Markdown). Only what is given changes.")
    def edit_card(ctx: Context, card_id: str, title: str | None = None, description: str | None = None) -> str:
        id, fields = _id(card_id, NO_CARD), {}
        if title is not None:
            fields["title"] = _text1(title, "title")
        if description is not None:
            fields["description"] = description
        return change(ctx, id, fields)

    @server.tool(description="Add a comment (Markdown) to a card.")
    def add_comment(ctx: Context, card_id: str, body: str) -> str:
        id, body = _id(card_id, NO_CARD), _text1(body, "comment")
        return run(ctx, lambda conn, project_id: _comment(_found(data.add_comment(conn, id, body, project_id))))

    @server.tool(description="List this project's features (groups of cards): id, name, and the spec they point at.")
    def list_features(ctx: Context) -> str:
        return run(ctx, lambda conn, project_id: [_feature(f) for f in data.list_features(conn, project_id) or []])

    @server.tool(description="Create a feature, optionally pointing at its spec (a path in the project).")
    def create_feature(ctx: Context, name: str, spec_path: str | None = None) -> str:
        name = _text1(name, "feature name")
        spec_path = (spec_path or "").strip() or None

        def work(conn, project_id):
            feature = data.create_feature(conn, project_id, name, spec_path)
            if feature is None:
                raise ToolError("no such project")
            return _feature(feature)

        return run(ctx, work)

    @server.tool(description="Put a card in one of this project's features, or take it out with null.")
    def set_feature(ctx: Context, card_id: str, feature_id: str | None) -> str:
        id = _id(card_id, NO_CARD)
        fields = {"feature_id": None if feature_id is None else _id(feature_id, OTHER_FEATURE)}
        return change(ctx, id, fields)

    return server
