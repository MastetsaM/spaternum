"""The board's MCP endpoint for Claude, at /mcp (planning/specs/agile-dashboard/02-mcp_spec.md).

PLACEHOLDER from the contract (00-contract_spec.md): every request answers 404 "Claude access isn't built yet".
02-mcp_spec replaces the body of this file and keeps these names:
- app(state) -> ASGI app. `state` is FastAPI's app.state, read at request time (state.pool opens later, in the
  lifespan; state.settings.claude_access says whether Claude access is on). main.py routes both /mcp and /mcp/ here
  as they are (no Mount, so no /mcp → /mcp/ redirect), so the app must answer whatever the path: dispatch to
  `server.session_manager.handle_request`, not to the Starlette app's own /mcp route.
  Build the MCPServer inside app(), not at import: every create_app() (each test) needs its own session manager,
  whose run() works once.
- lifespan(mcp_app) -> async context manager, entered by main.py's lifespan after the pool opens, with what app()
  returned (e.g. to run `server.session_manager.run()`).
- TRANSPORT_SECURITY: pass it as streamable_http_app(transport_security=...).
"""

from contextlib import asynccontextmanager

from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import JSONResponse

# The SDK's DNS-rebinding check (Host and Origin allow-lists) is off on purpose. The SDK turns it on for a server
# bound to 127.0.0.1 and then accepts only local Host headers, but `tailscale serve` forwards requests with the Pi's
# Tailscale name (<pi>.<tailnet>.ts.net), which would get 421. The boundary is Tailscale (only Mihail's devices
# reach the server) plus Claude's bearer token, which a rebinding web page can't know; the same reasoning as the
# allow-all CORS in main.py. POST bodies must still be application/json (the SDK checks that regardless).
TRANSPORT_SECURITY = TransportSecuritySettings(enable_dns_rebinding_protection=False)


def app(state):
    """The ASGI app main.py routes /mcp and /mcp/ to."""

    async def placeholder(scope, receive, send):
        if scope["type"] != "http":
            return
        await JSONResponse({"detail": "Claude access isn't built yet"}, status_code=404)(scope, receive, send)

    return placeholder


@asynccontextmanager
async def lifespan(mcp_app):
    """Runs for the server's whole life. Placeholder: nothing to run."""
    yield
