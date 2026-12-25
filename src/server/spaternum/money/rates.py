"""ECB euro reference rates and the filler that gives waiting entries their euro value
(planning/specs/money/01-server_spec.md, "ECB rates").

Which rate an entry or an invoice gets is decided in Postgres (migrations/002_rates.sql: money_rate_for and a row trigger), so every
push gets it in the same transaction. This file fetches the ECB's files into money_rates and, in a thread started by
the money router's lifespan, re-runs the trigger for entries and invoices still waiting (fill) once their rate is cached.

ECB_RATES_BASE (read here, not in config.py) is where the files are fetched from; empty = never fetch, the fill still
runs. Tests never touch the network: fetch() takes the function that gets a URL.
Public for tests: parse(xml), fetch(get, base, full), fill(conn), Filler.round(), INTERVAL, status().
"""

import logging
import os
import re
import threading
import urllib.request
import xml.etree.ElementTree as ET
from xml.parsers import expat
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

import psycopg
from psycopg import Connection

log = logging.getLogger("spaternum.money.rates")

DEFAULT_BASE = "https://www.ecb.europa.eu/stats/eurofxref/"
RECENT_FILE = "eurofxref-hist-90d.xml"  # the last 90 days: the usual fetch
FULL_FILE = "eurofxref-hist.xml"  # every day since 1999: only for entries older than the cache

INTERVAL = 600.0  # seconds between rounds; read before each wait, so tests can shorten it
FETCH_EVERY = timedelta(hours=1)  # while entries wait, after a fetch that worked
RETRY_AFTER = timedelta(minutes=10)  # after a fetch that failed
FULL_EVERY = timedelta(hours=24)  # the full file at most once a day (a currency the ECB never quotes waits forever)
FULL_AFTER_DAYS = 85  # an entry this old and older than the cache needs the full file
TIMEOUT = 15  # seconds, per request
MAX_BYTES = 32 * 1024 * 1024  # the full file is about 6 MB; more is refused
# 10 billion (tables.MAX_CENTS) / 0.001 = 10^15 cents, under JavaScript's 2^53 (Number.MAX_SAFE_INTEGER), so
# eur_cents stays exact on the devices; the SQL lookup ignores smaller rates too (migrations/003_min_rate.sql).
# The ECB's smallest rate is far above it (about 0.3).
MIN_RATE = Decimal("0.001")
MAX_RATE = Decimal("1000000000")

CURRENCY = re.compile(r"^[A-Z]{3}$")
RATE_TEXT = re.compile(r"^\d{1,12}(\.\d{1,12})?$")
DAY_TEXT = re.compile(r"^\d{4}-\d{2}-\d{2}$")

Get = Callable[[str], bytes]


def base() -> str:
    return os.environ.get("ECB_RATES_BASE", DEFAULT_BASE)


# ---- What GET /rates/status shows (in memory) -----------------------------------------------------------------------


@dataclass
class Status:
    last_attempt_at: datetime | None = None
    last_error: str | None = None
    last_ok_at: datetime | None = None
    last_full_at: datetime | None = None  # last attempt at the full file, worked or not


_status = Status()
_status_lock = threading.Lock()


def status() -> Status:
    with _status_lock:
        return Status(**vars(_status))


def reset_status() -> None:
    """Back to "never tried" (tests)."""
    global _status
    with _status_lock:
        _status = Status()


def _record(error: str | None, full: bool) -> None:
    now = datetime.now(timezone.utc)
    with _status_lock:
        _status.last_attempt_at = now
        _status.last_error = error
        if error is None:
            _status.last_ok_at = now
        if full:
            _status.last_full_at = now


# ---- Parsing and fetching -------------------------------------------------------------------------------------------


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


class _Doctype(Exception):
    pass


def _refuse_doctype(xml: bytes) -> None:
    """Expat reads the file in whatever encoding it declares (UTF-16 too) and stops at a DOCTYPE, before any
    entity is declared or expanded; the byte check above only sees ASCII."""

    def stop(*_args):
        raise _Doctype

    scan = expat.ParserCreate()
    scan.StartDoctypeDeclHandler = stop
    scan.EntityDeclHandler = stop
    try:
        scan.Parse(xml, True)
    except _Doctype:
        raise ValueError("ECB file has a DOCTYPE") from None
    except expat.ExpatError as exc:
        raise ValueError(f"ECB file is not XML: {exc}") from None


def parse(xml: bytes) -> dict[date, dict[str, Decimal]]:
    """The ECB file's days and rates (1 EUR = rate units), each rate as its exact decimal text.

    A day or rate that doesn't parse is skipped (logged once per file); a file with no usable day, or that isn't
    XML, raises ValueError. A DOCTYPE is refused: the ECB never sends one, and it is how entity tricks start.
    """
    if b"<!DOCTYPE" in xml or b"<!ENTITY" in xml:
        raise ValueError("ECB file has a DOCTYPE")
    _refuse_doctype(xml)
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise ValueError(f"ECB file is not XML: {exc}") from None
    days: dict[date, dict[str, Decimal]] = {}
    skipped = 0
    for cube in root.iter():
        if _local(cube.tag) != "Cube" or "time" not in cube.attrib:
            continue
        text = cube.attrib["time"]
        try:
            if not DAY_TEXT.match(text):
                raise ValueError
            day = date.fromisoformat(text)
        except ValueError:
            skipped += 1
            continue
        rates: dict[str, Decimal] = {}
        for child in cube:
            currency = child.attrib.get("currency", "")
            text = child.attrib.get("rate", "")
            if _local(child.tag) != "Cube" or not CURRENCY.match(currency) or not RATE_TEXT.match(text):
                skipped += 1
                continue
            try:
                rate = Decimal(text)
            except InvalidOperation:
                skipped += 1
                continue
            if not MIN_RATE <= rate <= MAX_RATE:
                skipped += 1
                continue
            rates[currency] = rate
        if rates:
            days[day] = rates
        else:
            skipped += 1
    if skipped:
        log.warning("ECB file: %d unreadable days or rates skipped", skipped)
    if not days:
        raise ValueError("ECB file has no day with rates")
    return days


class HttpsOnlyRedirects(urllib.request.HTTPRedirectHandler):
    """Follows a redirect only to another https:// address: the request is never sent over plain http."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith("https://"):
            raise ValueError("ECB redirected away from https")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def http_get(url: str) -> bytes:
    """GET over HTTPS only, 15 s timeout, no personal data in the request, at most MAX_BYTES read."""
    if not url.startswith("https://"):
        raise ValueError("ECB_RATES_BASE must be an https:// address")
    request = urllib.request.Request(url, headers={"User-Agent": "spaternum"})
    opener = urllib.request.build_opener(HttpsOnlyRedirects)
    with opener.open(request, timeout=TIMEOUT) as response:  # scheme checked above, redirects by the handler
        if not response.geturl().startswith("https://"):  # belt and braces
            raise ValueError("ECB redirected away from https")
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("ECB file is larger than 32 MB")
    return body


def store(conn: Connection, days: dict[date, dict[str, Decimal]]) -> None:
    rows = [(day, currency, rate) for day, rates in days.items() for currency, rate in rates.items()]
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO money_rates (day, currency, rate) VALUES (%s, %s, %s)
            ON CONFLICT (day, currency) DO UPDATE SET rate = excluded.rate
            WHERE money_rates.rate IS DISTINCT FROM excluded.rate
            """,
            rows,
        )


def _error_text(exc: BaseException) -> str:
    text = f"{type(exc).__name__}: {exc}".replace("\x00", "")
    return text[:300]


def fetch(get: Get, base: str, full: bool = False, conn: Connection | None = None) -> int:
    """Fetch the 90-day file (or the full one) from base, store its rates; returns the number of days stored.

    Records the attempt and its error for the status. Raises on any failure (nothing is stored then): the filler's
    round catches it. conn: where to store (the filler passes one from the pool); None = connect to DATABASE_URL.
    """
    url = base.rstrip("/") + "/" + (FULL_FILE if full else RECENT_FILE)
    try:
        days = parse(get(url))
        if conn is None:
            with psycopg.connect(os.environ["DATABASE_URL"]) as own:
                store(own, days)
        else:
            with conn.transaction():
                store(conn, days)
    except Exception as exc:
        _record(_error_text(exc), full)
        raise
    _record(None, full)
    log.info("ECB rates: %d days stored from %s", len(days), url)
    return len(days)


# ---- Filling waiting entries and invoices ---------------------------------------------------------------------------

# The same condition for both tables
WAITING = "eur_rate IS NULL AND currency <> 'EUR' AND archived_at IS NULL"


def fill(conn: Connection) -> int:
    """Re-runs the rate trigger for the waiting entries and invoices whose rate is now cached; returns how many got one.

    updated_at is untouched, so this never beats a device's pending edit. An entry's seq moves (so the row syncs to
    devices); an invoice isn't synced, so its UPDATE changes nothing itself. Rows that would still wait are left alone,
    so devices don't pull them again every round. The caller's transaction holds both: a restart mid-fill leaves
    nothing half-done.
    """
    cached = f"{WAITING} AND EXISTS (SELECT 1 FROM money_rate_for(currency, occurred_on))"
    entries = conn.execute(f"UPDATE money_entries SET seq = nextval('money_entries_seq') WHERE {cached}")
    invoices = conn.execute(f"UPDATE money_invoices SET updated_at = updated_at WHERE {cached}")
    return entries.rowcount + invoices.rowcount


def waiting_count(conn: Connection) -> int:
    """Entries only: what the status shows."""
    return conn.execute(f"SELECT count(*) AS n FROM money_entries WHERE {WAITING}").fetchone()["n"]


def latest_day(conn: Connection) -> date | None:
    return conn.execute("SELECT max(day) AS d FROM money_rates").fetchone()["d"]


def fetch_due(now: datetime, st: Status) -> bool:
    """While something waits: an hour after the last attempt, or ten minutes after a failed one."""
    if st.last_attempt_at is None:
        return True
    wait = RETRY_AFTER if st.last_error else FETCH_EVERY
    return now - st.last_attempt_at >= wait


def needs_full(oldest_waiting: date, oldest_cached: date | None, today: date, st: Status, now: datetime) -> bool:
    """The full file: an entry waits from before the cache's first day and more than 85 days ago; once a day."""
    if oldest_cached is not None and oldest_waiting >= oldest_cached:
        return False
    if (today - oldest_waiting).days <= FULL_AFTER_DAYS:
        return False
    return st.last_full_at is None or now - st.last_full_at >= FULL_EVERY


class Filler:
    """The thread: every INTERVAL, fetch if due, then fill. Errors are logged once per burst; it never stops."""

    def __init__(self, connect, get: Get = http_get, base_url: Callable[[], str] = base):
        self.connect = connect  # () -> context manager giving a connection (the pool's, in the app)
        self.get = get
        self.base_url = base_url
        self.stop_event = threading.Event()
        self.thread = threading.Thread(target=self.run, name="money-rates", daemon=True)
        self.failing: str | None = None  # the round error last logged; cleared when a round works

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.stop_event.set()
        self.thread.join(timeout=1)

    def run(self) -> None:
        # Waits first: the app (and the tests' apps) start without a fill racing their first requests
        while not self.stop_event.wait(INTERVAL):
            self.round()

    def round(self) -> None:
        """One round; never raises."""
        try:
            with self.connect() as conn:
                self.maybe_fetch(conn)
                filled = fill(conn)
                conn.commit()
            if filled:
                log.info("ECB rates: %d waiting entries and invoices got their rate", filled)
            if self.failing:
                log.info("money rates: rounds work again")
                self.failing = None
        except Exception as exc:  # database down, or anything unexpected: try again next round
            message = _error_text(exc)
            if message != self.failing:
                log.warning("money rates round failed: %s", message)
                self.failing = message

    def maybe_fetch(self, conn: Connection) -> None:
        url = self.base_url()
        if not url:
            return
        row = conn.execute(
            f"""
            SELECT min(occurred_on) AS d FROM (
                SELECT occurred_on FROM money_entries WHERE {WAITING}
                UNION ALL SELECT occurred_on FROM money_invoices WHERE {WAITING}
            ) AS waiting
            WHERE occurred_on <= current_date
            """
        ).fetchone()
        conn.commit()
        if row["d"] is None:
            return  # nothing waits: never fetch
        now = datetime.now(timezone.utc)
        st = status()
        if not fetch_due(now, st):
            return
        oldest_cached = conn.execute("SELECT min(day) AS d FROM money_rates").fetchone()["d"]
        conn.commit()
        full = needs_full(row["d"], oldest_cached, now.date(), st, now)
        try:
            fetch(self.get, url, full=full, conn=conn)
        except Exception as exc:
            # logged once per burst of the same failure; the status keeps the last error
            if st.last_error != _error_text(exc):
                log.warning("ECB rates fetch failed (retry in %d min): %s", RETRY_AFTER.seconds // 60, _error_text(exc))
            conn.rollback()


@asynccontextmanager
async def lifespan(app):
    """Starts the filler with the app (inside its lifespan, so the pool exists); stops it within 1 s."""
    pool = app.state.pool
    filler = Filler(lambda: pool.connection(timeout=5))
    filler.start()
    try:
        yield
    finally:
        filler.stop()
