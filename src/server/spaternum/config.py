"""Settings from environment variables. A missing one stops the server at start."""

import os
from dataclasses import dataclass
from pathlib import Path

REQUIRED = ("DATABASE_URL", "API_TOKEN", "DATA_DIR")


@dataclass(frozen=True)
class Settings:
    database_url: str
    api_token: str
    data_dir: Path
    log_level: str
    claude_token: str = ""  # Claude's own token for the board's MCP (/mcp); empty = Claude access off

    @property
    def claude_access(self) -> bool:
        """On only when CLAUDE_TOKEN is set and differs from API_TOKEN (the same token would open /api to Claude)."""
        return bool(self.claude_token) and self.claude_token != self.api_token


def load() -> Settings:
    missing = [name for name in REQUIRED if not os.environ.get(name)]
    if missing:
        raise SystemExit(f"Missing settings: {', '.join(missing)} (see .env.example)")
    return Settings(
        database_url=os.environ["DATABASE_URL"],
        api_token=os.environ["API_TOKEN"],
        data_dir=Path(os.environ["DATA_DIR"]),
        log_level=os.environ.get("LOG_LEVEL", "INFO").upper(),
        claude_token=os.environ.get("CLAUDE_TOKEN", "").strip(),
    )
