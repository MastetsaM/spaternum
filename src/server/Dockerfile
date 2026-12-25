# Built on the machine that runs it (ops/install.sh, ops/update.sh) — no registry.
FROM python:3.14-slim

COPY --from=ghcr.io/astral-sh/uv:0.13.4 /uv /usr/local/bin/uv

# git: each project is a git repo (planning/decisions/2026-11-26-project-files-on-server.md)
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PATH="/app/.venv/bin:$PATH"

# Dependencies first, so code changes don't reinstall them
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY spaternum ./spaternum

EXPOSE 8000
# --proxy-headers: requests arrive through tailscale serve
# --timeout-graceful-shutdown: without it a stop waits for the open /api/events streams, which never end, until
# Docker kills the server after 10 s; with it the server closes them after 5 s and shuts down properly
CMD ["uvicorn", "spaternum.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--timeout-graceful-shutdown", "5"]
