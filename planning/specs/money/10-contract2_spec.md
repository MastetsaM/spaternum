# Sub-spec 10 — Contract 2: subscriptions, invoices and yearly summary, shared parts

Part of [[money_spec]] (part 2, see its "Build plan (part 2)"). Builds everything the three tracks of part 2 share, alone and first: the migration, the models, the routes with their final shapes (as stubs), the RxDB collection, the addresses, the store and API calls, the shared form pieces and the empty views. The tracks then fill only their own files: [[money/11-server2_spec]], [[money/12-subscriptions_spec]], [[money/13-invoices_spec]]. It follows the patterns of [[money/00-contract_spec]] (integer cents, plain dates, no `CHECK`s, no foreign keys); they aren't repeated here.

**Branch:** `feature/money-2-contract`, from `feature/money-2`. Runs first and alone. If `fix/overnight-bugs` is in `main` by then, the orchestrator merges `main` into `feature/money-2` first (it may change `App.css`, `TotalsView.tsx` and `calendar/store.ts`).

## Two kinds of data
- **Subscriptions are synced** (RxDB), like entries and categories. Why: the parent spec makes only budgets, invoices, imports and reports online only, and a renewal is shown in the calendar, which works offline ([[calendar_spec]]). It is the same reason categories sync: what an offline screen shows must be on the device.
- **Invoices are online only** (parent spec, "Offline"): plain routes, nothing kept on the device.

## Migration (`money/migrations/004_subscriptions_invoices.sql`)
**`money_subscriptions`** (synced): `id uuid PK` (client-made), `book text NOT NULL`, `name text NOT NULL`, `amount_cents bigint NOT NULL`, `currency text NOT NULL`, `period_months integer NOT NULL` (1 = monthly, 3 = every 3 months, 12 = yearly), `renews_on date NOT NULL` (one real renewal date; every later one is counted from it), `created_at`, `updated_at`, `archived_at`, `seq` + sequence `money_subscriptions_seq`, index on `seq`, the `sync_notify` trigger. The next renewal is computed, never stored, so nothing has to be updated when a date passes.

**`money_invoices`** (online only):
| Column | |
|---|---|
| `id uuid PRIMARY KEY` | made by the server |
| `book text NOT NULL` | reports are per book |
| `number text NOT NULL` | as in the certified software, e.g. `FT 2026/12` |
| `client_id uuid NOT NULL` | id in the clients module |
| `amount_cents bigint NOT NULL`, `currency text NOT NULL` | as an entry's |
| `occurred_on date NOT NULL` | the invoice's date. Named as in `money_entries`, so the same rate trigger works |
| `due_on date NOT NULL` | |
| `paid_on date` | NULL = not paid. The status is derived from it, never stored |
| `pdf_id uuid` | the attached file; NULL = none |
| `entry_id uuid` | the income entry made from it; set once, never cleared |
| `eur_rate numeric`, `rate_on date`, `eur_cents bigint` | set by the trigger |
| `created_at`, `updated_at` (`DEFAULT now()`), `archived_at` | |

- Unique index on `lower(number)`, archived rows included, so restoring never clashes.
- `CREATE TRIGGER money_invoices_rate BEFORE INSERT OR UPDATE ON money_invoices FOR EACH ROW EXECUTE FUNCTION money_entries_rate();` The function only reads columns both tables have; no second copy.

## Sync model (`money/tables.py`)
```python
class Subscription(sync.SyncDoc):
    book: Book
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    amount_cents: int = Field(gt=0, le=MAX_CENTS, strict=True)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    period_months: int = Field(ge=1, le=120, strict=True)
    renews_on: Day
```
With the `text_postgres_can_store` validator. `SUBSCRIPTIONS = sync.SyncTable("money_subscriptions", Subscription)`; 11 adds the `reject` hook.

## API (final shapes; stubs here, filled by 11)
All under `/api/money`, token required. The sync router for `money_subscriptions` is real at once. Models in `models.py`, invoice routes in a new `invoices.py` (its own `APIRouter`, included by `routes.py`), totals and CSV routes in a new `yearly.py` (same).

| Call | Does | Answers |
|---|---|---|
| `GET/POST /money_subscriptions/pull`, `/push` | sync | as every synced table |
| `GET /invoices?book=` | the book's active invoices, newest date first, then number | `[Invoice]`; `422` bad book |
| `GET /invoices/{id}` | one | `Invoice`; `404` unknown or archived |
| `POST /invoices` `NewInvoice` | adds one | `201 Invoice`; `422` bad field, due before date, unknown or archived client; `409` number already used |
| `PATCH /invoices/{id}` `InvoiceChange` | changes only the fields sent | `Invoice`; `404`, `409`, `422` as above |
| `POST /invoices/{id}/paid` `{paid_on}` | marks it paid | `Invoice`; `404`; `409` already paid |
| `POST /invoices/{id}/unpaid` | takes the mark back | `Invoice`; `404`; `409` not paid, or its income entry is active |
| `POST /invoices/{id}/entry` `{category_id}` | makes the income entry | `Invoice`; `404`; `409` not paid, or it already has one; `422` category unknown, archived or of the other book |
| `POST /invoices/{id}/archive` | archives it | `InvoiceArchived {status: "archived"}`; `404` |
| `PUT /invoices/{id}/pdf` (raw `application/pdf`) | attaches or replaces the PDF | `Invoice`; `404`; `413` over 20 MB; `422` not a PDF or empty; `507` disk full |
| `GET /invoices/{id}/pdf` | the file | `application/pdf`; `404` none |
| `GET /totals/invoices?book=&from=&to=` | invoices dated in the range (dates optional, inclusive) | `InvoiceTotals`; `422` |
| `GET /csv?file=&book=&year=` | `file` = `summary`, `entries` or `invoices` | `text/csv; charset=utf-8`; `422` |

Shapes:
- `NewInvoice = {book, number, client_id, amount_cents, currency, occurred_on, due_on}`: number trimmed, 1–80 characters; amount, currency and dates with the rules of `Entry`; text Postgres can store. `InvoiceChange` = the same fields, all optional; an explicit `null` is `422`; a field that isn't listed is `422` in both (so `paid_on` can't be set this way).
- `Invoice = {id, book, number, client_id, amount_cents, currency, occurred_on, due_on, paid_on: date | null, pdf_id: UUID | null, entry_id: UUID | null, entry_archived: bool, eur_cents: int | null, created_at, updated_at}`. `entry_archived` = the entry in `entry_id` is archived. **No status field**: "overdue" depends on today's date where Mihail is, so the client derives it.
- `InvoiceTotals = {book, from, to, paid_count, paid_cents, unpaid_count, unpaid_cents, waiting}`: EUR cents by the rate of the invoice's date; counts include every invoice; `waiting` = those without a rate, missing from the cents.

**Stubs** return valid data and store nothing: one constant `SAMPLE` invoice in `invoices.py` for the list, `GET` and the changing calls (with the sent fields applied), `404` for the PDF, zeros for the totals, a header line for the CSV. 11 removes `SAMPLE`.

**Names for the CSV:** `clients.names(conn, ids) -> dict[UUID, str]` and `projects.names(conn, ids) -> dict[UUID, str]`, archived ones included, exported by each module's `__init__.py` (the modules' public functions; money never reads their tables). Real here, with one test each.

**Live events:** none new. Subscriptions use the table event; invoices are read again when their view opens, as budgets are.

**Archive:** the type comment and docstring in `archive/__init__.py` gain `subscription` and `invoice`. `money/archive.py` is 11's.

**`tests/server_foundation_test.py`:** the "not JSON" skip gains `/pdf` and `/csv` for `get`. Nothing else.

## Client
- **`App.css`: one `}` is missing** at the end of the `@media (max-width: 700px)` block of "Money: budgets, totals, categories" (just before the AI section). Everything after it applies only on the phone, the AI page's styles too. Add it first, otherwise the new sections would be phone-only. Then three empty sections at the end of the file: `/* ---- Money: subscriptions (money/12-subscriptions_spec.md) ---- */`, `/* ---- Calendar: layers (money/12-subscriptions_spec.md) ---- */`, `/* ---- Money: invoices and year (money/13-invoices_spec.md) ---- */`.
- **`sync/db.ts`**: type `MoneySubscription`, collection `money_subscriptions` (version 0), its `TABLES` and `addCollections` lines. `period_months`: `{ type: "integer", minimum: 1 }`; all fields required. **`sync/status.ts`**: `money_subscriptions: "Money subscriptions"`.
- **`money/types.ts`**: `Invoice`, `NewInvoice`, `InvoiceChange`, `InvoiceTotals`, `CsvFile` (`"summary" | "entries" | "invoices"`).
- **`money/view.ts`**: views `subscriptions`, `subscription`, `invoices`, `invoice`; `subscription` and `invoice` carry an `id` like `entry`. `LIST_OF = {entry: "entries", subscription: "subscriptions", invoice: "invoices"}`: which list a form belongs to.
- **`money/store.ts`**: `useSubscriptions()`, `putSubscription(sub)`, `archiveSubscription(id)`, as for entries.
- **`money/api.ts`**: `getInvoices(settings, book)`, `getInvoice`, `createInvoice`, `changeInvoice`, `markPaid(settings, id, paidOn)`, `markUnpaid`, `addInvoiceEntry(settings, id, categoryId)`, `archiveInvoice`, `putInvoicePdf(settings, id, file: Blob)`, `getInvoicePdf(settings, id): Promise<ArrayBuffer>`, `getInvoiceTotals(settings, {book, from, to})`, `getCsv(settings, file, book, year): Promise<Uint8Array>`. The two byte reads don't go through `call()` (it parses JSON) but handle offline, `401` and errors the same way, like `projects/files.ts` `readFile`.
- **`money/saveFile.ts`** (new): `saveCsv(name, bytes): Promise<boolean>`: the system's save dialog (`save` from `@tauri-apps/plugin-dialog`, default name, filter `csv`), then `writeFile` from `@tauri-apps/plugin-fs`. `false` when cancelled: `null` on the PC, a rejection with "cancelled" on Android. Any other error is thrown. Both plugins are already installed; `capabilities/default.json` gains `dialog:allow-save`.
- **`screens/money/form.tsx`** (new): the pieces of `EntryForm.tsx` that all three forms need, moved without changing how they work: `Frame` (with a `back` label), `Field`, `CurrencyField` (the list plus "Other…") and `LeaveQuestion` (Save · Discard · Keep editing). `EntryForm.tsx` imports them.
- **`screens/ProjectReader.tsx`**: `PdfPages` gets `export`. Nothing else.
- **`MoneyScreen.tsx`**: links in the order Entries, Subscriptions, Invoices, Budgets, Totals, Categories; a form marks its list active (`LIST_OF`); leaving a form opened from a link goes to its list; the four new views, the forms with `key={id}`.
- **Stubs**, props fixed here: `SubscriptionsView` and `InvoicesView` get `ViewProps`; `SubscriptionForm` gets `{id, book, onDone}`; `InvoiceForm` gets `{id, book, month, navigate, onDone}`; `YearSummary` gets `{book, year}`.
- **`TotalsView.tsx`**: one import and `{range === "year" && <YearSummary book={book} year={Number(month.slice(0, 4))} />}` at the end of the view, outside the block that needs the totals. No other track touches this file.
- **`archive/archive.ts`**: filters `subscription` ("Subscriptions") and `invoice` ("Invoices"), row labels "Subscription" and "Invoice"; the filter "Money" becomes "Money entries", since it only shows entries. `archive_test.ts` follows.
- **`api/schema.ts`** regenerated; `App.tsx` and `Layout.tsx` need no change (the route already takes any view).

## Docs
`src/CONTEXT.md`: only the `money/`, `sync/`, `calendar/` and `MoneyScreen` descriptions. [[2026-11-26-server-file-layout]]: `invoices/<pdf_id>.pdf` in the tree. [[TECH]]: `invoices/` next to audio under "Server".

## Owned files
Server: `money/migrations/004_subscriptions_invoices.sql`, `money/{tables,models,routes}.py`, `money/{invoices,yearly}.py` (new, stubs), `archive/__init__.py`, `clients/{__init__,data}.py`, `projects/{__init__,data}.py` (only `names`), `tests/money2_contract_test.py` (new), `tests/server_foundation_test.py` (one line).
Client: every file named under "Client", `money/view_test.ts`, `money/saveFile_test.ts` (new), `src-tauri/capabilities/default.json`, the five stub components.
Docs: the three under "Docs", and this sub-spec's Results.

## Forbidden files
`sync.py`, `migrate.py`, `main.py`, `config.py`, `money/{data,rates,archive}.py`, `money/migrations/001…003`, `notes/**`, `calendar/**` (server and client), `board/**`, `screens/CalendarScreen.tsx`, `BudgetsView.tsx`, `CategoriesView.tsx`, `ClientMoney.tsx`, `package.json`, `pnpm-lock.yaml`, `Cargo.toml`, `pyproject.toml`, `uv.lock`. No new packages. If one must change, stop and report.

## Test setup
`TEST_DATABASE=spaternum_test_money2_contract`; API on 8830, Vite on 1470; scratch subfolder `money2-contract/` in the session scratchpad. Checks: the whole server suite, `pnpm test`, `pnpm build`, one look in offscreen WebKit.

## Acceptance criteria
1. The migration applies on an empty database and on one with part 1's data, and again as a no-op.
2. `/openapi.json` has every route and shape above; every route refuses a missing or wrong token with `401`.
3. A subscription survives a push/pull round trip. Bad ones → `422`: amount `0`, `1.5`; `period_months` `0`, `121`, `1.5`; `renews_on` `2027-02-29`; currency `eur`; an empty name; a NUL in the name.
4. An EUR invoice inserted by SQL gets `eur_cents` from the trigger; a USD one on a day with a cached rate gets that rate; one without stays NULL.
5. Two invoices whose numbers differ only in case can't both be stored.
6. Every stub answers its shape.
7. `clients.names` and `projects.names` include archived ones and leave out unknown ids.
8. `view_test.ts`: the new views and ids round-trip; an id on a list view is dropped.
9. `saveFile_test.ts` (plugins mocked): saved, cancelled both ways, a write error thrown.
10. Entry form unchanged: add, edit, "Other…" currency, Back with unsaved changes (offscreen WebKit).
11. `App.css` braces balance; the AI page's "New agent" buttons get their style on the PC.
12. All suites and the build pass. Six Money links fit in the tool panel at 360 px.

## Error and failure paths
- **App newer than the server** (the Pi not updated yet): the subscriptions pull answers `404`, and the existing warning says "Money subscriptions isn't syncing (server: 404)". Entries and the rest keep syncing. Update the server before the apps.
- **An existing device database:** the new collection is created empty and pulls; no version bump for the others.

## Edge cases
An address with an unknown view still opens Entries; `/money/invoice` without an id opens a new one.

## Out of scope
What the stubs stand for (11, 12, 13) and everything in the parent's "Not built in this run".

## Choices made in this run (UI text for Mihail to confirm)
- **Period as a number of months**: covers monthly, quarterly and yearly with one integer and one rule. Weekly subscriptions aren't possible.
- **One invoice number once**, across both books and the archive: a repeat is almost surely a typing mistake or a second tap.
- **Each invoice has a book**, although invoices are normally Business, because the summary is per book.
- **`occurred_on` for the invoice's date**, so the ECB trigger is shared.
- **The yearly summary lives in Totals → This year** instead of a view of its own: income, costs and categories for the year are already there.
- Text: links "Subscriptions", "Invoices"; archive filters "Money entries", "Subscriptions", "Invoices".

## Results (2026-12-25)
Built straight on `feature/money-2` (no contract branch), as listed.
- **Real:** the migration, the subscriptions' sync (server and RxDB), `names()` in clients and projects, all input validation and shapes, addresses and links, store and API calls, `saveCsv`, the shared form pieces, archive filters.
- **Stubs:** invoice routes (`SAMPLE`), invoice totals (zeros), CSV (BOM and header line, already 11's columns), the five client components. `PUT …/pdf` reads and drops the body; `404`, `409`, `413`, `507` and "not a PDF" are 11's.
- **For 11:**
  - `checked_dates` in `invoices.py` answers "due before the invoice's date" as a plain message. It isn't in the model, because a `PATCH` with one date needs the stored other one; the stub checks a `PATCH` only when both are sent.
  - `InvoiceChange` is read with `model_dump(exclude_unset=True)`: a field left out reads as `None` on the object, but `null` is never accepted.
  - `From`, `To` and `checked_range` moved from `routes.py` to `models.py`, so `yearly.py` can use them without a circular import.
- **For 12 and 13** (`screens/money/form.tsx`):
  - `Frame {back, onBack}`, `Field {label, error}`.
  - `CurrencyField {value, lastForeign, error, onChange, children}`: it keeps the "Other…" state itself, so mount it only once the form is filled; `lastForeign` is `null` when nothing is remembered.
  - `LeaveQuestion {blocker, canSave, onSave, onDiscard}`: the form keeps its own `useBlocker` and its "leaving on purpose" flag, which `onDiscard` sets.
  - All three forms get `key={id}`, so a saved new invoice's own address mounts a fresh form.
- **Checked in offscreen WebKit** against a local server: the entry form (add, "Other…", edit, Back with Save, Discard and Keep editing), every new address and link, every API call, a subscription pushed, pulled and archived, the archive filters, the "New agent" style at 1200 px, six links at 360 px.
- **Not checked:** the save dialog itself, on the PC or Android (the plugins are mocked in the tests).
- **Found, not changed:** `serverNow()` can step back by up to a second when the clock offset is measured again (the `Date` header has whole seconds). Two writes to the same row within that time can end with the second one refused as older. It happened once, with a script that archived a subscription milliseconds after making it; it applies to every synced table.

## Related
[[money_spec]] · [[money/00-contract_spec]] · [[money/11-server2_spec]] · [[money/12-subscriptions_spec]] · [[money/13-invoices_spec]] · [[archive_spec]] · [[calendar_spec]] · [[2026-10-21-sync-rxdb]] · [[2026-11-26-server-file-layout]] · [[2026-10-20-architecture-modular-monolith]] · [[TECH]] · [[CONTEXT]]
