"""The FastAPI app. Run: uv run --env-file .env uvicorn spaternum.main:app"""

import json
import logging
from contextlib import asynccontextmanager, nullcontext

from fastapi import APIRouter, Depends, FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from psycopg import OperationalError
from psycopg_pool import PoolTimeout

from spaternum import archive, board, calendar, claude, clients, config, db, events, logs, money, notes, projects
from spaternum.projects import files as project_files
from spaternum.auth import require_token

log = logging.getLogger("spaternum")


class Health(BaseModel):
    status: str
    database: str  # up or down


class AsgiEndpoint:
    """Wraps an ASGI app for a route. Starlette takes a plain function as a request handler (GET only); an object
    gets the raw ASGI call, every method."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        await self.app(scope, receive, send)


def load_board_mcp():
    """The board's MCP module, or None if the MCP package can't be imported: the server then starts without /mcp
    and everything else works (00-contract_spec.md, Error and failure paths)."""
    try:
        from spaternum.board import mcp
    except ImportError as e:
        log.error("Claude access (/mcp) is unavailable, the MCP package didn't import: %s", e)
        return None
    return mcp


def create_app(extra_routers: tuple[APIRouter, ...] = ()) -> FastAPI:
    settings = config.load()
    logs.setup(settings.log_level)
    board_mcp = load_board_mcp()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        log.info(
            "starting: data_dir=%s log_level=%s database=%s",
            settings.data_dir,
            settings.log_level,
            settings.database_url.split("@")[-1],  # host/db only, no password
        )
        if settings.claude_token and not settings.claude_access:
            log.warning("CLAUDE_TOKEN must differ from API_TOKEN; Claude access is off")
        log.info("Claude access (/mcp): %s", "on" if claude.current(settings).on else "off")
        app.state.pool = db.open_pool(settings.database_url)
        project_files.install_template(settings.data_dir)
        from spaternum.projects.watcher import Watcher

        watcher = Watcher(app.state.pool, lambda: app.state.settings.data_dir)
        watcher.start()
        async with board_mcp.lifespan(mcp_app) if mcp_app else nullcontext():
            yield
        watcher.stop()
        app.state.pool.close()

    app = FastAPI(title="Spaternum", lifespan=lifespan)
    app.state.settings = settings
    mcp_app = board_mcp.app(app.state) if board_mcp else None

    # Before CORS, so CORS wraps it: the 500 it answers for a crash gets the CORS headers too. Without them the
    # webview blocks the answer and the app says the server isn't reachable.
    app.middleware("http")(logs.log_requests)
    # The Tauri webview's origin differs per platform; the token is the real check.
    # Date is exposed so clients can measure their clock drift.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Date", "X-Version"],
    )

    @app.exception_handler(PoolTimeout)
    @app.exception_handler(OperationalError)
    async def database_down(request, exc):
        log.warning("database unavailable: %s", exc)
        return JSONResponse({"detail": "database unavailable"}, status_code=503)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        """FastAPI's own 422, written with ASCII escapes: the error echoes the input, and a lone surrogate in it
        (valid JSON, not valid Unicode) would otherwise fail to encode and turn the 422 into a 500."""
        try:
            body = json.dumps({"detail": jsonable_encoder(exc.errors())}, ensure_ascii=True)
        except (RecursionError, UnicodeDecodeError):  # nested too deep, or bytes that aren't text: without the echo
            errors = [{"type": e["type"], "loc": e["loc"], "msg": e["msg"]} for e in exc.errors()]
            body = json.dumps({"detail": errors}, ensure_ascii=True)
        return Response(body, status_code=422, media_type="application/json")

    @app.get("/health", response_model=Health)
    def health():
        try:
            with app.state.pool.connection(timeout=2) as conn:
                conn.execute("SELECT 1")
            database = "up"
        except (PoolTimeout, OperationalError):
            database = "down"
        return {"status": "ok", "database": database}

    api = APIRouter(prefix="/api", dependencies=[Depends(require_token)])
    api.include_router(events.router)
    api.include_router(claude.router)
    api.include_router(notes.router)
    api.include_router(calendar.router)
    api.include_router(projects.router)
    api.include_router(projects.ai_router)
    api.include_router(clients.router)
    api.include_router(archive.router)
    api.include_router(money.router)
    api.include_router(board.router)
    for router in extra_routers:
        api.include_router(router)
    app.include_router(api)

    # Claude's MCP endpoint, outside /api: it has its own token (board/mcp.py). Exact routes rather than
    # app.mount("/mcp"): a Mount answers POST /mcp with a redirect to /mcp/, which an MCP client may not follow.
    # Both addresses reach the same app, unchanged; .mcp.json uses /mcp.
    if mcp_app:
        app.add_route("/mcp", AsgiEndpoint(mcp_app), include_in_schema=False)
        app.add_route("/mcp/", AsgiEndpoint(mcp_app), include_in_schema=False)
    return app


app = create_app()
