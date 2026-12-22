"""The FastAPI app. Run: uv run --env-file .env uvicorn spaternum.main:app"""

import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from psycopg import OperationalError
from psycopg_pool import PoolTimeout

from spaternum import archive, calendar, clients, config, db, events, logs, notes, projects
from spaternum.projects import files as project_files
from spaternum.auth import require_token

log = logging.getLogger("spaternum")


class Health(BaseModel):
    status: str
    database: str  # up or down


def create_app(extra_routers: tuple[APIRouter, ...] = ()) -> FastAPI:
    settings = config.load()
    logs.setup(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        log.info(
            "starting: data_dir=%s log_level=%s database=%s",
            settings.data_dir,
            settings.log_level,
            settings.database_url.split("@")[-1],  # host/db only, no password
        )
        app.state.pool = db.open_pool(settings.database_url)
        project_files.install_template(settings.data_dir)
        from spaternum.projects.watcher import Watcher

        watcher = Watcher(app.state.pool, lambda: app.state.settings.data_dir)
        watcher.start()
        yield
        watcher.stop()
        app.state.pool.close()

    app = FastAPI(title="Spaternum", lifespan=lifespan)
    app.state.settings = settings

    # The Tauri webview's origin differs per platform; the token is the real check.
    # Date is exposed so clients can measure their clock drift.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Date", "X-Version"],
    )
    app.middleware("http")(logs.log_requests)

    @app.exception_handler(PoolTimeout)
    @app.exception_handler(OperationalError)
    async def database_down(request, exc):
        log.warning("database unavailable: %s", exc)
        return JSONResponse({"detail": "database unavailable"}, status_code=503)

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
    api.include_router(notes.router)
    api.include_router(calendar.router)
    api.include_router(projects.router)
    api.include_router(clients.router)
    api.include_router(archive.router)
    for router in extra_routers:
        api.include_router(router)
    app.include_router(api)
    return app


app = create_app()
