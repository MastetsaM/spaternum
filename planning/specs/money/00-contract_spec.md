# Sub-spec 00 — Contract: Money's tables, shapes and empty screens

Part of [[money_spec]] (part 1, see its "Build plan"). Builds everything the three tracks share, alone and first: the migration, the sync models, the route stubs with their final shapes, the RxDB collections, the address rules of the Money screen, the store that reads and writes the local database, the archive hooks (stubs), the rail entry, the route and the empty screen pieces. The tracks then fill only their own files: [[money/01-server_spec]], [[money/02-entries_spec]], [[money/03-reports_spec]].

**Branch:** `feature/money-contract`, from `feature/money`. Runs first and alone. **If agile-dashboard is already in `main` when this starts, the orchestrator rebases `feature/money` on `main` first**; otherwise the contract rebases after it merges (see "After the agile-dashboard merge").

## How money is stored (the core of the contract)
- **Amounts are integers in hundredths ("cents")** of the entry's currency: `amount_cents bigint`, always **> 0**. The direction comes from `kind` (income, expense, transfer), never from a sign. Every currency uses hundredths, also JPY (0 decimals) and KWD (3 decimals): the form accepts at most 2 decimals. This keeps one rule for the phone and the server; the cost is that a 3-decimal currency is rounded to 2 decimals on entry (noted under "Choices made overnight").
- Largest amount: `10_000_000_000_00` cents (10 billion), well under JavaScript's exact-integer limit (2^53), so sums in the app stay exact as plain `number` integers.
- **The euro value is server-owned**: `eur_rate numeric` (euros → currency, exactly as the ECB publishes it, e.g. `1.0823` = 1 EUR is 1.0823 USD), `rate_on date` (the ECB day whose rate was used) and `eur_cents bigint` (= `round(amount_cents / eur_rate)`, half away from zero, Postgres `numeric` arithmetic). For EUR entries: rate `1`, `rate_on` = the entry's date, `eur_cents` = `amount_cents`. All three are `NULL` while the rate is missing. A device never computes them; it shows "rate pending" (02). 01 fills them (trigger + filler).
- **No floats for money anywhere**: Postgres `bigint` / `numeric`; JSON integers for cents; `eur_rate` travels as a **string** (`"1.0823"`); the app parses typed amounts from text to cents with string rules (02), never `parseFloat(x) * 100`; sums are integer additions. Server sums are cast to `bigint` (`sum()` of `bigint` gives `numeric`, which FastAPI would turn into a float).
- **Dates:** an entry has `occurred_on date` (`"YYYY-MM-DD"`), the day as Mihail sees it on the device. No time and no time zone, so a month is simply the first 7 characters, the same on the phone, the PC and the server.
- **Books** are fixed: `"business"`, `"personal"` (text, not a table).
- **Currency**: any 3 capital letters (`^[A-Z]{3}$`), so a later currency needs no change. Whether the ECB quotes it is found out when the rate is looked up (01).

## Tables (`spaternum/money/migrations/001_money.sql`)
No foreign keys, as in notes: devices push in no fixed order, and client/project ids belong to other modules ([[2026-10-20-architecture-modular-monolith]]). **No `CHECK` constraints on synced tables**: a push that broke one would answer `500`; the rules are checked by the Pydantic models instead (a bad document → `422`).

**`money_categories`** (synced): `id uuid PK` (client-made), `book text NOT NULL`, `name text NOT NULL`, `hidden boolean NOT NULL DEFAULT false` (= archived category; see below), `created_at`, `updated_at`, `archived_at`, `seq` + sequence `money_categories_seq`, index on `seq`, the `sync_notify` trigger.
- **Starting list** inserted by the migration, with fixed ids (`00000000-0000-4000-8000-0000000000NN`, NN = 01…12) so every device gets the same rows: Business: *Client work, Software, Hardware, Travel, Taxes, Other*; Personal: *Salary, Food, Home, Transport, Health, Other*. `created_at = updated_at = now()`, `seq = nextval(...)`.
- An archived category stays on every device with `hidden = true`, so entries can still show its name; it is **never** archived with `_deleted` (01 refuses that). It does not appear on the Archive page; it is restored on Money's Categories view (03).

**`money_entries`** (synced): `id uuid PK`, `book text NOT NULL`, `kind text NOT NULL`, `to_book text` (transfers only: the book the money goes to), `occurred_on date NOT NULL`, `amount_cents bigint NOT NULL`, `currency text NOT NULL`, `category_id uuid`, `note text NOT NULL DEFAULT ''`, `client_id uuid`, `project_id uuid`, `eur_rate numeric`, `rate_on date`, `eur_cents bigint`, `created_at`, `updated_at`, `archived_at`, `seq` + `money_entries_seq`. Indexes: `seq`, `occurred_on`, `client_id`, `project_id`, `category_id`, and a partial index `WHERE eur_rate IS NULL`. The `sync_notify` trigger.

**`money_rates`** (server only): `day date`, `currency text`, `rate numeric NOT NULL`, `PRIMARY KEY (day, currency)`.

**`money_budgets`** (online only): `category_id uuid PRIMARY KEY`, `limit_cents bigint` (`NULL` = no limit), `updated_at timestamptz NOT NULL DEFAULT now()`. A budget is a setting, not Mihail's data, so clearing it sets `NULL` (nothing deleted).

`spaternum/migrate.py`: `"money"` added to `MODULES` (one line). The rate trigger is **not** here: 01 adds it as `002_rates.sql`.

## Sync models (`spaternum/money/tables.py`)
```python
Book = Literal["business", "personal"]

class Category(sync.SyncDoc):
    book: Book
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    hidden: bool = False

class Entry(sync.SyncDoc):
    book: Book
    kind: Literal["income", "expense", "transfer"]
    to_book: Book | None = None
    occurred_on: date
    amount_cents: int = Field(gt=0, le=1_000_000_000_000)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    category_id: UUID | None = None
    note: str = Field("", max_length=2000)
    client_id: UUID | None = None
    project_id: UUID | None = None
    eur_rate: str | None = None   # server-owned; numeric in Postgres, string in JSON
    rate_on: date | None = None   # server-owned
    eur_cents: int | None = None  # server-owned
```
- Strict inputs (added while building the contract): `amount_cents` is `strict` (a JSON whole number only: `1.0`, `"5"` and `true` are refused), and `occurred_on` accepts only `"YYYY-MM-DD"` (the board's `Day` rule: a datetime string or a number → `422`, not cut to a date). The same `Day` is used for the `from`/`to` query parameters.
- `Entry` has a model validator (contract writes it, 01 tests it): `transfer` ⇒ `to_book` set and ≠ `book`, `category_id`, `client_id`, `project_id` all `None`; `income`/`expense` ⇒ `to_book` is `None`. A broken document → `422` for the push.
- `CATEGORIES = sync.SyncTable("money_categories", Category)` and `ENTRIES = sync.SyncTable("money_entries", Entry, server_owned=["eur_rate", "rate_on", "eur_cents"])`. 01 adds the `reject` / `on_archive` hooks; the contract leaves them `None`.
- **`spaternum/sync.py`**: `to_doc` turns a `Decimal` into `str` (two lines, next to the `UUID` case), so `eur_rate` reaches devices as `"1.0823"`. No other change in `sync.py`.

## API (fixed here; stubs in this branch, filled by 01)
All under `/api/money`, token required. Router in `spaternum/money/routes.py`, exported by `spaternum/money/__init__.py` as `router` (prefix `/money`, which also includes the two sync routers). Models in `spaternum/money/models.py`.

| Call | Does | Answers | Stub in 00 |
|---|---|---|---|
| `GET /money_entries/pull`, `POST /money_entries/push` | sync (`sync.router(ENTRIES)`) | as every synced table | real (the sync helper) |
| `GET /money_categories/pull`, `POST /money_categories/push` | sync | same | real |
| `GET /budgets?month=YYYY-MM&book=` | every category with a limit, with what's used that month (expenses only, in EUR) | `[Budget]`; `422` bad month (years 0001–9998) or book | `[]` |
| `PUT /budgets/{category_id}` `{limit_cents: int \| null}` | sets or clears a category's monthly limit (EUR cents, `> 0`) | `Budget` (for the current month); `404` unknown category; `422` | `404` "no such category" |
| `GET /totals?book=&from=&to=` | totals per book, category, client and project for the dates given (both optional, inclusive) | `Totals`; `422` bad dates or `from > to` | every book with zeros and empty lists |
| `GET /totals/clients/{id}?from=&to=` | one client's income and costs per book | `PartyTotals` | zeros |
| `GET /totals/projects/{id}?from=&to=` | one project's, same | `PartyTotals` | zeros |
| `GET /rates/status` | how the ECB rates stand | `RateStatus` | `{latest_day: null, last_attempt_at: null, last_error: null, waiting: 0}` |

Shapes (`models.py`), all money in **EUR cents** (`int`):
- `Budget = {category_id, book, name, hidden, month: "YYYY-MM", limit_cents, used_cents, waiting}`; `waiting` = expenses of that month in that category still without a rate (not in `used_cents`).
- `Sums = {income_cents, expense_cents}`; `CategorySums = Sums + {category_id: UUID | null}`; `ClientSums = Sums + {client_id}`; `ProjectSums = Sums + {project_id}`.
- `BookTotals = {book, income_cents, expense_cents, transfer_in_cents, transfer_out_cents, waiting, by_category: [CategorySums], by_client: [ClientSums], by_project: [ProjectSums]}`. Transfers are **not** in income or expense; they have their own two numbers.
- `Totals = {from: date | null, to: date | null, books: [BookTotals]}` (both books unless `book` is given, Business first).
- `PartyTotals = {id, from, to, books: [{book, income_cents, expense_cents, waiting}]}`.
- `RateStatus = {latest_day: date | null, last_attempt_at: datetime | null, last_error: str | null, waiting: int}`.
- Field names `from`/`to` are Python keywords: use `Field(alias="from")` with `populate_by_name`, and `serialization_alias`, so the JSON keys are `from` and `to`.

**Rate filler hook:** the router is built as `APIRouter(prefix="/money", lifespan=rates.lifespan)`; the contract's `spaternum/money/rates.py` has only a `lifespan(app)` async context manager that yields and does nothing. FastAPI 0.150 merges an included router's lifespan into the app's, inside it (so `app.state.pool` exists) — **unsure until tested**: the contract adds a test that the hook runs once per app start. If it doesn't, stop and report; the fallback is one line in `main.py`'s lifespan.

**Archive hooks:** `spaternum/money/archive.py` with `list_archived(conn) -> []` and `restore(conn, id) -> False` (01 fills them). `spaternum/archive/__init__.py`: `money` in the import and in `MODULES` (`"money": money`), and `entry` in the two type comments. Archive type for an entry: **`entry`**.

**`main.py`:** `money` in the import line and `api.include_router(money.router)` after `archive.router`. Nothing else.

**No network in tests:** `tests/conftest.py` gets one line, `os.environ["ECB_RATES_BASE"] = ""` (next to `DATABASE_URL`), so no test anywhere can reach the ECB. `.env.example` documents `ECB_RATES_BASE` (default `https://www.ecb.europa.eu/stats/eurofxref/`, empty = never fetch).

## Client changes in this branch
- `sync/db.ts`: types `MoneyEntry`, `MoneyCategory` (from `schema.ts`, minus `_deleted`), collections `money_entries`, `money_categories` (version 0), their `TABLES` rows (`/api/money/money_entries`, `/api/money/money_categories`) and `addCollections` lines. Schema rules:
  - `amount_cents`: `{ type: "integer", minimum: 1 }`; `eur_cents`: `{ type: ["integer", "null"] }`; `eur_rate`, `rate_on`, `to_book`, `category_id`, `client_id`, `project_id`: `nullableText`; `occurred_on`: `text`; `book`: `{ type: "string", enum: ["business", "personal"] }`; `kind`: enum of the three; `hidden`: `bool`.
  - Required: everything the server model requires (`id, book, kind, occurred_on, amount_cents, currency, note, created_at, updated_at`; categories `id, book, name, hidden, created_at, updated_at`).
  - The three server-owned fields are pulled and pushed back unchanged; the server ignores what a device sends for them.
- `money/types.ts` (new): `BOOKS = ["business", "personal"]`, `BOOK_LABELS = {business: "Business", personal: "Personal"}`, `KINDS`, `KIND_LABELS = {income: "Income", expense: "Expense", transfer: "Transfer"}`, and the API types re-exported from `schema.ts` (`Budget`, `Totals`, `BookTotals`, `PartyTotals`, `RateStatus`).
- `money/view.ts` (new, pure, tested in `money/view_test.ts`): the Money screen's address. Route `/money/:view?/:id?`, `view` ∈ `entries` (default) | `budgets` | `totals` | `categories` | `entry` (the form; `id` = `new` or an entry id). Query: `book` (`business` | `personal`, default `business`), `month` (`YYYY-MM`, default this month on the device). `parseView(params, search, today)` → `{view, id, book, month}` with unknown values replaced by defaults; `viewPath(state)` → the address. Also `thisMonth(today: Date)` and `addMonths("2026-12", 1) === "2027-01"`.
- `money/store.ts` (new): reads and writes the two collections, like `calendar/store.ts`: `useEntries(): MoneyEntry[] | null`, `useCategories(): MoneyCategory[] | null` (all, hidden ones too; RxDB live queries), `putEntry(entry)` and `putCategory(category)` (set `updated_at = serverNow()` and upsert), `archiveEntry(id)` (`_deleted: true` with a new `updated_at`). No rules in here.
- `money/api.ts` (new): `getBudgets(settings, month, book)`, `setBudget(settings, categoryId, limitCents | null)`, `getTotals(settings, {book?, from?, to?})`, `getClientTotals(settings, id, range)`, `getProjectTotals(settings, id, range)`, `getRateStatus(settings)`, all through `call()`. Typed with `schema.ts`.
- `screens/MoneyScreen.tsx` (new): `<Layout title="Money" tools={…}>`; reads the address with `parseView`; the tool panel holds the book switch (Business / Personal), the month (‹ Dec 2026 ›) and the view links (Entries, Budgets, Totals, Categories); main shows the view component. This frame is final; the views are stubs:
  - `screens/money/EntriesView.tsx`, `screens/money/EntryForm.tsx` (02) — render "Loading…".
  - `screens/money/BudgetsView.tsx`, `screens/money/TotalsView.tsx`, `screens/money/CategoriesView.tsx`, `screens/money/ClientMoney.tsx` (03) — render nothing but their title.
  - Props are fixed here (`screens/money/props.ts`): every view gets `{book, month}` plus `navigate(state, replace?)` (`replace` = a selection change, no new Back step); the book switch and the month arrows replace, the view links push; `EntryForm` gets `{id: "new" | string, book, month, onDone()}`; `ClientMoney` gets `{clientId}`.
- `App.tsx`: one import and one route, `{ path: "/money/:view?/:id?", element: connected(<MoneyScreen />) }`, after the clients routes.
- `layout/Layout.tsx`: `Wallet` added to the lucide import and one entry in `SECTIONS` **after Clients** (`{ to: "/money", label: "Money", icon: Wallet }`). After Clients, not after Projects, so it doesn't touch the line ai-menu adds after Projects.
- `archive/archive.ts`: `{ type: "entry", label: "Money" }` at the end of `FILTERS` and `entry: "Money entry"` at the end of `TYPE_LABELS` (agile-dashboard adds `card` at the same places: keep both).
- `App.css`: at the end, the frame's own short section `/* ---- Money: frame, the tool panel (money/00-contract_spec.md) ---- */` (book switch, month row), then two empty sections with a comment each, separated by a blank line: `/* ---- Money: entries and form (money/02-entries_spec.md) ---- */` and `/* ---- Money: budgets, totals, categories (money/03-reports_spec.md) ---- */`. Each track writes only inside its own.
- `api/schema.ts`: regenerated (`API_SCHEMA_URL=http://127.0.0.1:8800/openapi.json pnpm gen:api` with this branch's server running on 8800).
- `src/CONTEXT.md`: rows for `money/` (server), `money/` (client), `MoneyScreen` and `screens/money/`; the sync list gains `money_entries`, `money_categories`.

## After the agile-dashboard merge
If this branch was made before agile-dashboard reached `main`: rebase on `main`; in `main.py`, `migrate.py`, `archive/__init__.py`, `App.tsx`, `archive/archive.ts`, `App.css` keep both sides (only adjacent lines); regenerate `schema.ts`; run both suites again.

## Owned files
New: `src/server/spaternum/money/{__init__.py, tables.py, models.py, routes.py, rates.py, archive.py}`, `src/server/spaternum/money/migrations/001_money.sql`, `src/server/tests/money_contract_test.py`, `src/client/src/money/{types.ts, view.ts, view_test.ts, store.ts, api.ts}`, `src/client/src/screens/MoneyScreen.tsx`, `src/client/src/screens/money/*.tsx` (the stubs), `src/client/src/screens/money/props.ts` (the views' props).
Changed (only as listed): `sync.py`, `migrate.py`, `main.py`, `archive/__init__.py`, `tests/conftest.py`, `.env.example`, `sync/db.ts`, `App.tsx`, `layout/Layout.tsx`, `archive/archive.ts`, `App.css`, `api/schema.ts`, `src/CONTEXT.md`, `archive/archive_test.ts` (its filter list gains `entry`).

## Forbidden files
`notes/**`, `calendar/**`, `projects/**`, `clients/**` (server and client), `screens/ProjectScreen.tsx`, `ProjectTabs.tsx`, `ProjectsScreen.tsx`, `ClientsScreen.tsx`, `board/**`, `sync/events.ts`, `sync/live.ts`, `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `uv.lock`. **No new packages.** If one must change, stop and report.

## Test setup
- `TEST_DATABASE=spaternum_test_money_contract`.
- API on 8800 (`uv run --env-file .env uvicorn spaternum.main:app --port 8800`), Vite on 1461 (`pnpm vite --port 1461 --strictPort`).
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/money-contract/`.
- Checks: `uv run --env-file .env pytest` (whole suite), `pnpm test`, `pnpm build`.

## Acceptance criteria
1. Migrations apply on an empty database and again (no-op); the 12 starting categories exist with the fixed ids, 6 per book.
2. `GET /openapi.json` has every route and model above with the shapes given; `from`/`to` appear under those names.
3. Push/pull round-trip for an entry and a category; an entry pushed with `eur_rate`, `rate_on`, `eur_cents` set keeps `NULL` on the server (server-owned).
4. A push with a bad entry → `422`, never `500`: amount `0`, `-5`, `1.5`, over the limit; currency `usd`, `EURO`; a transfer without `to_book`, or with `to_book == book`, or with a category; an expense with `to_book`; `occurred_on` `2026-02-30`.
5. A `numeric` value in a synced row reaches the pull as a string (test with a row whose `eur_rate` is set by SQL).
6. Each stub answers its shape; `GET /api/archive` still works with `money` in `MODULES`.
7. The router's lifespan runs once per app start (test).
8. The whole server suite passes unchanged.
9. `pnpm test` (incl. `view_test.ts`: defaults, unknown values, month arithmetic across a year end) and `pnpm build` pass.
10. The rail and bottom bar show Money after Clients; `/#/money` shows the frame with the four view links; the Archive page has a "Money" filter. Checked once in offscreen WebKit with Tauri stubbed (memory note "Check the PC app myself"), including a 360 px wide window to see the six bottom-bar sections fit.

## Error and failure paths
- A stub answers its real shape (or the `404` named), so the client tracks can build against it.
- Opening the app with the new RxDB collections on a device that has the old database: new collections are created empty and pull; existing ones are untouched (no schema version bump for them).

## Must keep working
Every existing route, sync of notes and calendar, the Archive page (old types), the rail and bottom bar.

## Out of scope
Everything the stubs stand for (01, 02, 03); see [[money_spec]] "Not built in this run".

## Choices made overnight
- **Hundredths for every currency**, positive amounts with a `kind`. Simpler than per-currency decimals; JPY/KWD edge noted.
- **`eur_rate` as a string in JSON** (one generic `Decimal → str` line in `sync.py`) rather than a float.
- **Categories synced, archived with `hidden`**, not `_deleted`: a `_deleted` row leaves every device, and entries would lose their category's name.
- **Budgets keyed by category** (a category belongs to one book, so "per category and book" holds). One standing monthly limit, the same every month; no history of past limits.
- **Starting categories** (names for Mihail to confirm): Business — Client work, Software, Hardware, Travel, Taxes, Other; Personal — Salary, Food, Home, Transport, Health, Other.
- **Rail:** lucide `Wallet`, label "Money", after Clients. Archive filter label "Money", row type "Money entry".
- **`ECB_RATES_BASE` read in `money/rates.py`**, not `config.py` (agile-dashboard changes `config.py` tonight; the setting is optional and only Money's).

## Results (2026-12-23)
- Built as listed, on `feature/money` directly (no separate contract branch). Real: migration, models and push rules, sync of both tables, `Decimal → str` in `sync.py`, the router lifespan hook (FastAPI 0.150 merges it inside the app's lifespan, tested: once per start, pool open), RxDB collections, address, store, API calls, frame. Stubs: budgets, totals, rate status, archive hooks, the six view components.
- Changes to this sub-spec while building: strict `amount_cents` and `occurred_on`; `screens/money/props.ts`; `navigate(state, replace?)`; a short frame section in `App.css`; `archive_test.ts` updated.
- An app can start only once (the board's MCP session manager), so the lifespan test starts two apps.
- Checked in offscreen WebKit: rail and bottom bar show Money after Clients; six sections fit at 360 px (a sixth simulated); the frame, month and book switch (replace), view links; RxDB keeps `eur_rate` as a string; the Archive page has a Money filter.

## Related
[[money_spec]] · [[money/01-server_spec]] · [[money/02-entries_spec]] · [[money/03-reports_spec]] · [[archive_spec]] · [[notes_spec]] · [[2026-10-21-sync-rxdb]] · [[2026-10-20-offline-latest-write-wins]] · [[2026-10-21-database-access-plain-sql]] · [[2026-10-20-architecture-modular-monolith]] · [[CONTEXT]] · [[TECH]]
