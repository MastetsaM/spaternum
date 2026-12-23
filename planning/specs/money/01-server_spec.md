# Sub-spec 01 — Server: ECB rates, sync rules, budgets, totals, archive

Part of [[money_spec]] (sections "Currency", "What it tracks", "Books"). Fills the server stubs of [[money/00-contract_spec]] with the real logic. No client code.

**Branch:** `feature/money-server`, from `feature/money` after the contract is merged. Runs at the same time as 02 and 03: it shares no file with them.

## Owned files
- `src/server/spaternum/money/rates.py` (replaces the stub body; keeps `lifespan(app)`)
- `src/server/spaternum/money/migrations/002_rates.sql` (new)
- `src/server/spaternum/money/tables.py` (adds the hooks below; the models' fields stay as the contract made them)
- `src/server/spaternum/money/routes.py`, `src/server/spaternum/money/data.py` (new: budget and totals queries), `src/server/spaternum/money/archive.py`
- `src/server/tests/money_test.py`, `src/server/tests/money_rates_test.py`, `src/server/tests/fixtures/ecb/*.xml` (new)
- `planning/specs/archive_spec.md`: only the `type` list and the filter list (add `entry` / "Money", 2026-12-23)
- This sub-spec's Results.

## Forbidden files
`spaternum/sync.py`, `main.py`, `migrate.py`, `archive/__init__.py`, `config.py`, `tests/conftest.py`, `money/models.py` (shapes are fixed; if one must change, stop and report), `money/migrations/001_money.sql`, every other module, `src/client/**`, `pyproject.toml`, `uv.lock`. **No new packages**: `urllib.request`, `xml.etree.ElementTree`, `decimal` and `threading` from the standard library are enough (`httpx` is only a dev dependency, so the server can't use it).

## Test setup
- `TEST_DATABASE=spaternum_test_money_server`.
- API (only if needed by hand): port 8810. Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/money-server/`.
- **Tests never touch the network.** `ECB_RATES_BASE` is empty in every test (conftest); fetching is tested by passing a fake `get(url) -> bytes` that returns fixture files. A fixture is a trimmed copy of the ECB's format (write it by hand: a few days, USD, GBP, JPY, one weekend gap and one holiday gap).
- Checks: `uv run --env-file .env pytest` (whole suite).

## ECB rates (`rates.py`, `002_rates.sql`)
**Source:** the ECB's euro foreign exchange reference rates, free, published around 16:00 CET on each TARGET working day:
- `<base>eurofxref-hist-90d.xml`: the last 90 days. The usual fetch.
- `<base>eurofxref-hist.xml`: every day since 1999. Fetched only when an entry still waiting is older than the oldest day in the cache and more than 85 days old.
- `<base>` = `ECB_RATES_BASE`, default `https://www.ecb.europa.eu/stats/eurofxref/`; empty = never fetch.
- Format: `<Cube time="YYYY-MM-DD"><Cube currency="USD" rate="1.0823"/>…</Cube>` in the namespace `http://www.ecb.int/vocabulary/2002-08-01/eurofxref`. Parsed with ElementTree; each rate is kept as the exact decimal text (`Decimal(rate)`), upserted into `money_rates`. A day or rate that doesn't parse is skipped and logged; a file with no day at all is an error.
- Fetch: `urllib.request` with a 15 s timeout, a `User-Agent` of `spaternum` (no personal data), at most 32 MB read (more = error), HTTPS only.

**Which rate an entry gets (`002_rates.sql`, a `BEFORE INSERT OR UPDATE` row trigger on `money_entries`, so every push is covered without touching `sync.py`):**
1. `currency = 'EUR'` → rate `1`, `rate_on = occurred_on`, `eur_cents = amount_cents`.
2. On update, if `currency`, `occurred_on` and `amount_cents` are unchanged and the row already has a rate → keep it (old totals don't move).
3. Otherwise look up the last `money_rates` row for that currency with `day <= occurred_on`. It is used only if it is **final**: its `day` equals `occurred_on`, or the cache holds any day after `occurred_on` (the ECB has published since, so nothing newer can come for that date). It must also be at most **7 days** before `occurred_on` (weekends and holidays are at most 4–5 days; a currency the ECB stopped quoting doesn't get a years-old rate).
4. Used → `eur_rate`, `rate_on = day`, `eur_cents = round(amount_cents / rate)` (half away from zero). Not usable → all three `NULL` (waiting).
- The trigger only writes the three server-owned columns; it never changes `updated_at`.

**The filler (`rates.lifespan`):** a daemon thread started when the app starts, stopped (within 1 s) when it stops, like `projects/watcher.py`:
- Every `INTERVAL` (600 s; module-level so tests can shorten it): if some entries are waiting with `occurred_on <= current_date` and the last fetch attempt was over an hour ago (or over 10 minutes ago if it failed), fetch (90-day file, or the full one as above) and upsert.
- Then, every round, `UPDATE money_entries SET seq = nextval('money_entries_seq') WHERE eur_rate IS NULL AND currency <> 'EUR' AND archived_at IS NULL` — the trigger fills what it can; rows that got a rate sync to devices because `seq` moved; `updated_at` is untouched, so it never beats a device's pending edit. Only rows that will get a rate may get a new `seq`, so devices don't pull the same waiting rows every 10 minutes: `002_rates.sql` defines the lookup of step 3 as a SQL function (e.g. `money_rate_for(currency, day)` returning the rate and its day, or nothing), the trigger calls it, and the fill's `WHERE` adds `AND money_rate_for(currency, occurred_on) IS NOT NULL`.
- Keeps `last_attempt_at` and `last_error` in memory for `GET /rates/status`. Every error (network, parse, database down) is logged and the thread carries on. `ECB_RATES_BASE` empty → never fetches, still runs the fill update.
- Public for tests: `fetch(get, base, full=False) -> int` (days stored), `fill(conn) -> int` (rows filled), `parse(xml: bytes) -> dict[date, dict[str, Decimal]]`.

## Sync rules (`tables.py`)
- **Entries, archived = locked** (as calendar events): `reject` refuses a push that changes an archived entry; archiving it again is fine only with the same fields (a `_deleted: true` push that changes any field is refused too, fix round 2026-12-23); the device gets the server's row back. Restore is only from the Archive page.
- **Entry category of the other book** (fix round 2026-12-23): the `correct` hook stores the entry without a category and sends it back. An unknown `category_id` is kept, because categories and entries sync separately and a new category can arrive after its entry. Budgets count only entries of the category's own book, and totals count a category of the other book as none.
- **Categories:** `reject` refuses `_deleted: true` (archiving is `hidden`) and a change of `book`; the device gets the server's row back.
- Latest `updated_at` wins for everything else (the sync helper).

## Budgets and totals (`data.py`, `routes.py`)
- Only entries with `archived_at IS NULL` count. Sums are `coalesce(sum(eur_cents), 0)::bigint`; entries with `eur_cents IS NULL` are counted in `waiting`, never in sums.
- **Budget used** = expenses (`kind = 'expense'`) of that category with `occurred_on` in the month (`>= first day` and `< first day of next month`). Income and transfers don't count. `GET /budgets` lists categories with a non-null limit for that book (hidden ones too, with `hidden: true`), by name.
- `PUT /budgets/{category_id}`: `limit_cents` > 0 and ≤ the entry limit, or `null` to clear; unknown category → `404`.
- **Totals** for a book: `income_cents`, `expense_cents` from entries of that book; `transfer_out_cents` = transfers with `book` = it, `transfer_in_cents` = transfers with `to_book` = it. `by_category` (including `category_id: null`), `by_client` and `by_project` (only rows with an id), each sorted by `expense_cents + income_cents` descending. Dates inclusive; `from > to` → `422`.
- `PartyTotals`: the same sums for one client or project id, per book (both books always listed). An id with no entries → zeros, not `404` (the money module doesn't know other modules' ids).
- Month parameter `^\d{4}-(0[1-9]|1[0-2])$`, book `business|personal`; anything else → `422`.

## Archive (`archive.py`)
- `list_archived`: one item per archived entry, `type: "entry"`, `items: 0`, `title` = `"<amount> <currency> · <category name or Transfer> · <YYYY-MM-DD>"` plus `" · <note's first line>"` if there's a note (amount with 2 decimals and a dot, e.g. `12.50 USD`).
- `restore`: `archived_at = NULL`, `updated_at = now()`, new `seq`; `False` if nothing archived has that id.

## Acceptance criteria
1. `parse` reads the fixture; bad days/rates are skipped; an empty or non-XML file raises.
2. `fetch` with a fake `get` stores the fixture's rates; with a `get` that raises (timeout, HTTP 500), nothing is stored, `last_error` is set, and nothing raises out of the thread's round.
3. Trigger: EUR entry gets rate 1 at once; a USD entry dated on a day with a rate gets it; one dated Saturday gets Friday's once a later day is cached, and stays waiting before that; one dated after the last cached day waits; a currency the ECB doesn't quote (`XYZ`) waits; a 7-day gap rule case; changing amount, currency or date recomputes; changing only the note keeps the rate; rounding cases (e.g. `100000 / 1.0823 = 92396`, a half case).
4. `fill` fills waiting rows once their rate is cached, moves `seq` only for rows that changed, and never changes `updated_at`.
5. A push of an entry while the rate is unknown succeeds (`200`), never blocks; the same entry pulled after `fill` has `eur_rate` as a string, `rate_on`, `eur_cents`.
6. Archived entry: an edit push is refused and the server row returned; re-archiving is fine; it appears on `GET /api/archive?type=entry` with the title above; restore brings it back and it pulls as active.
7. Category: `_deleted` push and a book change are refused; `hidden` works.
8. Budgets: used counts only that month's expenses of that category (entries on the last day of the month in, the first day of the next out), skips archived and waiting ones (counted in `waiting`); `PUT` sets, clears, `404`, `422`.
9. Totals: income/expense/transfers per book; a transfer shows as out in one book and in in the other; per client and project; date filter inclusive; `from > to` → `422`; client/project totals for an unknown id → zeros.
10. Every bad input in this spec → `4xx`, never `500` (one test per route).
11. With the database down, the routes answer `503` (existing handler) and the filler thread logs and keeps running.
12. The whole server suite passes.

## Error and failure paths
- **ECB unreachable / slow / bad file:** entries are saved anyway, waiting; the filler retries after 10 minutes, then hourly while rows wait. Status shows the last error.
- **Phone offline:** nothing on the server changes; the entry arrives later and gets its rate then (or waits).
- **Sync conflicts:** latest `updated_at` wins; server-owned columns are never overwritten by a push.
- **Server restarted mid-fill:** the update is one statement; nothing half-done.

## Must keep working
Every other module's sync and routes; the Archive page with all old types; the server starting with `ECB_RATES_BASE` empty or the ECB down.

## Out of scope
CSV import, invoices, subscriptions, yearly summary/export, investments ([[money_spec]] "Not built in this run"). A manual rate for a currency the ECB doesn't quote (Open for Mihail).

## Choices made overnight
- **Rate in a Postgres trigger**, so every push gets it in the same transaction without changing the shared sync helper.
- **"Final" rule instead of a holiday calendar:** a weekend or holiday entry waits until the next ECB day is published, then gets the last rate before it. No TARGET holiday list to keep up.
- **7-day limit** on how old the rate may be.
- **Fetch at most hourly while something waits, every 10 minutes after a failure; never when nothing waits.**
- Archive title format above (new UI text for Mihail to confirm).

## Results (2026-12-23)
- Built as specified on `feature/money-server`: `002_rates.sql` (`money_rate_for`, `money_eur_cents`, the row trigger, a `(currency, day)` index), `rates.py` (parse, fetch, fill, the filler thread, status), `data.py` + `routes.py` (budgets, totals, party totals, rate status), the push rules in `tables.py`, `archive.py`. Tests: `money_rates_test.py` (56), `money_test.py` (47); whole server suite 456 passed. No network in any test.
- Choices beyond the text above:
  - The trigger keeps a euro value that server code writes itself (SQL by hand, a later manual rate); a push never writes those columns, so it can't use this. Needed to keep the contract test that sets `eur_rate` by hand green.
  - The thread waits one `INTERVAL` before its first round (no fill racing an app's first requests).
  - The full file at most once a day (an `XYZ` entry older than the cache would otherwise fetch it hourly).
  - `parse` refuses a DOCTYPE in any encoding the file declares (expat scan first, so a UTF-16 file can't slip one past the byte check), rates outside 0.001–1e9, and rate text other than plain digits; the SQL lookup also ignores rates below 0.001 (`003_min_rate.sql`): 10 billion in cents / 0.001 = 10^15, so `eur_cents` never passes JavaScript's 2^53 (fix round 2026-12-23; it was 0.0001, which allowed 10^16).
  - `http_get` follows a redirect only to another `https://` address (`HttpsOnlyRedirects`), so nothing is ever requested over plain http.
  - `fetch(get, base, full=False, conn=None)`: optional `conn`; None connects to `DATABASE_URL`.
  - A category that arrives new with `_deleted` (no server row to send back) is kept as `hidden`.
  - Archive title without a category: `No category`.
  - Text with NUL or a lone surrogate is refused with 422 by a validator on both sync models (fields unchanged). Without it Postgres answered 500.
  - Totals `waiting` for a book counts transfers into it too; budget answers to `PUT` are for the server's current month.

## Related
[[money_spec]] · [[money/00-contract_spec]] · [[money/02-entries_spec]] · [[money/03-reports_spec]] · [[archive_spec]] · [[calendar_spec]] · [[2026-10-20-offline-latest-write-wins]] · [[2026-10-21-database-access-plain-sql]] · [[TECH]]
