"""Claude access to the boards (/mcp): the token and the on/off switch (settings_spec.md, Claude access).

CLAUDE_TOKEN in the environment wins (as before). Without it the server keeps its own random token and the switch in
DATA_DIR/claude-access.json, changed from the app's Settings through /api/claude. /mcp asks `current()` on every
request, so a switch or a new token applies at once.
"""

import json
import logging
import os
import secrets
import threading
from dataclasses import dataclass

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

log = logging.getLogger("spaternum.claude")

FILE = "claude-access.json"
_lock = threading.Lock()


@dataclass(frozen=True)
class Access:
    on: bool
    token: str  # "" when off
    from_env: bool


def current(settings) -> Access:
    """What /mcp accepts right now."""
    if settings.claude_token:
        return Access(settings.claude_access, settings.claude_token if settings.claude_access else "", True)
    saved = _read(settings)
    on = bool(saved.get("on")) and bool(saved.get("token"))
    token = saved.get("token", "") if on else ""
    if token == settings.api_token:  # never: random, but the API token must never open /mcp
        return Access(False, "", False)
    return Access(on, token, False)


def _path(settings):
    return settings.data_dir / FILE


def _read(settings) -> dict:
    try:
        data = json.loads(_path(settings).read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        log.warning("claude access file unreadable, access off: %s", type(e).__name__)
        return {}
    if not isinstance(data, dict) or not isinstance(data.get("token", ""), str):
        log.warning("claude access file malformed, access off")
        return {}
    return data


def _write(settings, data: dict) -> None:
    path = _path(settings)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def set_on(settings, on: bool) -> Access:
    with _lock:
        data = _read(settings)
        if on and not data.get("token"):
            data["token"] = secrets.token_hex(32)
        data["on"] = on
        _write(settings, data)
    log.info("claude access %s", "on" if on else "off")
    return current(settings)


def new_token(settings) -> Access:
    with _lock:
        data = _read(settings)
        data["token"] = secrets.token_hex(32)
        _write(settings, data)
    log.info("claude access: new token made")
    return current(settings)


# ---- /api/claude ------------------------------------------------------------------------------------------------

router = APIRouter(prefix="/claude")


class AccessOut(BaseModel):
    on: bool
    token: str
    from_env: bool


class AccessChange(BaseModel):
    on: bool


def _out(a: Access) -> dict:
    return {"on": a.on, "token": a.token, "from_env": a.from_env}


ENV_ONLY = "The Claude token is set on the server (CLAUDE_TOKEN in ops/.env)"


@router.get("", response_model=AccessOut)
def get_access(request: Request):
    return _out(current(request.app.state.settings))


@router.put("", response_model=AccessOut)
def put_access(change: AccessChange, request: Request):
    settings = request.app.state.settings
    if settings.claude_token:
        raise HTTPException(409, ENV_ONLY)
    try:
        return _out(set_on(settings, change.on))
    except OSError as e:
        log.warning("claude access: couldn't save: %s", e)
        raise HTTPException(503, "Couldn't save on the server") from None


@router.post("/new-token", response_model=AccessOut)
def post_new_token(request: Request):
    settings = request.app.state.settings
    if settings.claude_token:
        raise HTTPException(409, ENV_ONLY)
    try:
        return _out(new_token(settings))
    except OSError as e:
        log.warning("claude access: couldn't save: %s", e)
        raise HTTPException(503, "Couldn't save on the server") from None
