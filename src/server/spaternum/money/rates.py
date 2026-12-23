"""ECB euro reference rates and the filler that gives waiting entries their euro value.

Contract stub (planning/specs/money/00-contract_spec.md): only the lifespan hook, run once per app start by the
money router. 01-server_spec replaces the body (fetch, parse, fill, status) and keeps lifespan(app).
ECB_RATES_BASE (read here, not in config.py) is where the files are fetched from; empty = never fetch.
"""

import os
from contextlib import asynccontextmanager

DEFAULT_BASE = "https://www.ecb.europa.eu/stats/eurofxref/"


def base() -> str:
    return os.environ.get("ECB_RATES_BASE", DEFAULT_BASE)


@asynccontextmanager
async def lifespan(app):
    yield
