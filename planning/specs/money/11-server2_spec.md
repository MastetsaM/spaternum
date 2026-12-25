# Sub-spec 11 — Server: invoices, PDFs, yearly totals, CSV, archive

Part of [[money_spec]] (sections "What it tracks" → Subscriptions, Invoices; "Currency"; "Decided 2026-12-22" → Taxes). Fills the stubs of [[money/10-contract2_spec]], which has the tables, routes, shapes and status codes. No client code.

**Branch:** `feature/money-2-server`, from `feature/money-2` after the contract is merged. Runs at the same time as 12 and 13 and shares no file with them.

## Owned files
- `src/server/spaternum/money/`: `invoices.py`, `yearly.py`, `pdf.py` (new), `tables.py` (only the subscriptions hook), `rates.py` (only the filler's queries), `archive.py`, `data.py` (only if a query is shared).
- `src/server/tests/`: `money_invoices_test.py`, `money_yearly_test.py`, `money_subscriptions_test.py` (new); `money_test.py`, `money_rates_test.py` (additions); `money2_contract_test.py` (only the stub assertions).
- `planning/specs/archive_spec.md`: only the type list and the filter list. This sub-spec's Results.

## Forbidden files
`money/models.py`, `money/routes.py`, `money/migrations/**` (if a shape or the migration must change, stop and report), `sync.py`, `main.py`, `migrate.py`, `config.py`, `archive/__init__.py`, `tests/conftest.py`, every other module, `src/client/**`, `pyproject.toml`, `uv.lock`. No new packages (`csv` and `io` are in the standard library).

## Test setup
`TEST_DATABASE=spaternum_test_money2_server`; API on 8831 if needed by hand, with its own `DATA_DIR`; scratch subfolder `money2-server/`. Tests write files only under pytest's `tmp_path` (replace `app.state.settings`). No network.

## Rules
**Subscriptions:** an archived one is locked, as an entry is. Make `entry_is_locked` work for both tables instead of copying it. Latest `updated_at` wins otherwise.

**Invoices (`invoices.py`)**
- An archived invoice is `404` on every route except the Archive page's.
- **Client:** `clients.get` must find it when it is set or changed (`422` "no such client", also for an archived one). An invoice whose client was archived later can still be changed, paid and archived, as long as `client_id` isn't sent, or is sent unchanged.
- **Number:** taken → `409` "Invoice FT 2026/12 already exists", or "… is in the archive. Restore it from the Archive page." The unique index decides when two requests race (`UniqueViolation` → the same `409`).
- **Dates:** `due_on` before `occurred_on` → `422` "due before the invoice's date"; on a `PATCH`, checked on the result.
- **Paid, unpaid, entry** each lock the row first (`SELECT … FOR UPDATE`), so two taps or two devices can't both pass the check:
  - Paid twice → `409` "Already paid on 2026-12-20"; the first date stays.
  - **Entry:** one income entry per invoice, ever. Not paid → `409`. `entry_id` already set → `409` "It already has an income entry", or "Its income entry is archived. Restore it from the Archive page." The entry: the invoice's book, amount, currency and client; `kind` income; `occurred_on` = `paid_on`; the category sent; note `Invoice <number>`; new id, `created_at = updated_at = now()`, a new `seq`. It is written in the same transaction as `entry_id`, gets its rate from the trigger (of the day it was paid), and syncs to devices.
  - **Unpaid** while the entry is active → `409` "Archive its income entry first". With the entry archived it works; `entry_id` stays.
- Changing or archiving an invoice never changes its entry, and the other way round.

**PDF (`pdf.py`)**
- Kept at `DATA_DIR/invoices/<pdf_id>.pdf`, a new `pdf_id` per upload. Replacing a PDF only points the row at the new file: the old one stays on disk (the app deletes nothing). `ops/backup.sh` already copies all of `files/`.
- Upload, as `notes/audio.py` does it: stream to a temporary file in the same folder, `fsync`, rename, then update the row. The size is counted while it streams (20 MB); a longer `Content-Length` is refused before reading. The first bytes must be `%PDF-`.
- Anything that fails (disconnect, size, disk full, not a PDF, invoice archived meanwhile) removes the temporary file and leaves the row and the previous PDF as they were.
- A row whose file is missing on disk → `404` "The PDF is missing on the server", logged as an error.

**Rates (`rates.py`):** the filler also fills waiting invoices, and one waiting invoice alone is enough to fetch. An `UPDATE` that changes nothing re-runs the trigger. `updated_at` stays. `waiting` in `/rates/status` keeps counting entries only.

**Totals and CSV (`yearly.py`)**
- `InvoiceTotals`: active invoices of the book by `occurred_on`. An invoice is **never** added to income: only its entry is, so nothing counts twice.
- CSV for a book and a year (1–9999): `;` between cells, decimal comma, no thousands mark, `\r\n`, UTF-8 with a BOM; dates `YYYY-MM-DD`; amounts made from integer cents with string rules, never a float. Quoting by Python's `csv`.
- A text cell that starts with `=`, `+`, `-`, `@`, tab or carriage return gets a `'` in front, so a spreadsheet doesn't run it as a formula (the file may go to the accountant). Amounts are not text cells: a negative net stays a number.
- **`entries`:** active entries of the book in that year, transfers from either side, by date then `created_at`: `Date;Kind;Category;Amount;Currency;Rate;Rate date;Amount EUR;Client;Project;Note`. Kind: Income, Expense, Transfer in, Transfer out. No rate yet → the three rate cells are empty.
- **`invoices`:** active invoices dated in that year: `Number;Client;Date;Due;Paid on;Amount;Currency;Rate;Rate date;Amount EUR;PDF` (PDF: yes or no).
- **`summary`:** `Part;Name;Income EUR;Expenses EUR;Net EUR;Amount EUR;Count`. Rows: `Total`; one `Category` row each, by name ("No category" last, "(archived)" added to archived ones); `Transfers` In and Out (Amount); `Invoices` Paid and Unpaid (Amount, Count); `Not counted` for entries and for invoices without a rate (Count), only when there are any. Its numbers come from `data.book_totals` and the invoice totals, so the file and the screen always agree.

**Archive (`archive.py`):** besides entries, `subscription` ("Adobe CC · 12.50 EUR · every month", "every N months", "every year" for 12) and `invoice` ("FT 2026/12 · Acme · 1200.00 EUR"), `items: 0`. `restore` tries the three tables; a restored subscription gets a new `seq` and `updated_at` like an entry.

## Acceptance criteria
1. Subscriptions: an edit pushed to an archived one is refused and the server's row comes back; archived → on `GET /api/archive?type=subscription` with the title above; restored → pulls as active.
2. Create, read, change and list invoices; every status code in the contract's table has a test, and no bad input answers `500` (NUL and lone surrogates in the number, `1.5`, `true` and `"5"` as amounts, `2027-02-29`, `null` for a field, an unknown field).
3. The same number twice, in another case, and while the first is archived → `409` with the right message. Two creates at the same moment → one `201`, one `409`.
4. A client archived after the invoice: the invoice still lists, changes and gets paid; choosing an archived client is `422`.
5. Paid twice → `409` and the first date stays. Entry twice, also at the same moment → one entry in the database.
6. The entry appears in `/money_entries/pull`, in that month's totals and the client's totals. Unpaid is refused while it is active and works once it is archived.
7. A USD invoice waits, then `fill` gives it a value; the filler fetches when only an invoice waits.
8. PDF: upload and read back the same bytes; replace (new `pdf_id`, both files on disk); `404`, `413` (with and without `Content-Length`), `422` (HTML, empty), `507` (a faked `OSError`); a connection cut halfway leaves the old PDF readable and no `.part` file.
9. Invoice totals: 31 December and 1 January fall in the right year, archived ones don't count, waiting ones are counted apart, books don't mix.
10. CSV: each file against an exact expected text, including a note with `;`, quotes and a line break, a note `=1+1`, a transfer seen from both books, a waiting USD entry, an archived category and an archived client, a negative net, and an empty year (header, and zeros in the summary).
11. The summary file's numbers equal `GET /totals` and `GET /totals/invoices` for that year.
12. Restoring an archived invoice brings back its PDF, its paid date and its entry link.
13. `SAMPLE` is gone. Database down → `503`. The whole server suite passes.

## Error and failure paths
- **Server stopped during an upload:** at most a `.part` file is left; the row still has the previous PDF.
- **Answer lost after a create or paid:** repeating it gives `409`, never a second invoice or entry.
- **`DATA_DIR` not writable:** `500`, logged; the invoice stays as it was.

## Must keep working
Entries, budgets, totals, the rate filler and the Archive page as in part 1.

## Out of scope
PDF export, reading data out of the PDF, creating entries for renewals, bank import.

## Choices made in this run (UI text for Mihail to confirm)
- **20 MB per PDF.** Invoices are usually well under 1 MB; a scan can reach a few.
- **One entry per invoice, linked for good**, so restoring an old entry can't count the income twice.
- **Editing an invoice doesn't change its entry**: both are Mihail's records, and he may have corrected the entry by hand. The form says so (13).
- **CSV with `;` and a decimal comma**: what Excel and LibreOffice open correctly with Portuguese settings.
- **Three CSV files.** The spec says "yearly summary and CSV export". The summary is the first file, but an accountant needs the lines behind it. Column names are in English, like the app.
- The upload loop repeats a few lines of `notes/audio.py`: importing another module's internals is against the architecture. A shared helper is a possible later clean-up.
- The error messages above.

## Results (2026-12-25)
Built as listed; the whole server suite passes (904 tests, 27 files). All 13 criteria are met, each with tests in `money_invoices_test.py`, `money_yearly_test.py`, `money_subscriptions_test.py` or `money_rates_test.py`.
- **Races** are tested with requests at the same moment on real connections; without the row lock those tests fail. The two-creates race also has a test where the first transaction is still open when the second create comes.
- **The upload cut halfway** is tested against a real server with a socket that closes. By hand with `curl` on 8831: `413` arrives as an answer, with and without `Content-Length`.
- **Choices the spec didn't settle:**
  - Messages: "no such invoice", "It isn't paid" (unpaid and entry), "no such category in this book", "no PDF", "This file isn't a PDF", "The PDF is over 20 MB", "server disk full".
  - 20 MB = 20 × 1024 × 1024 bytes.
  - `paid_on` may be before the invoice's date (a payment in advance) or in the future: nothing checks it.
  - The "already exists" message shows the number as it is stored, not as it was typed.
  - Summary: a category id the server doesn't have yet is "Unknown category", just before "No category", as on the screen. In the entries file its cell is empty, as for no category.
  - An archived client or project has its plain name in the files; only the summary's categories get "(archived)".
  - If the database fails after the PDF is in place, the new file stays on disk without a row: the commit may have gone through, and then deleting it would lose the PDF.
  - Two invoices swapping numbers at the same moment: one gets "already exists" (`409`), not `503` (security test, 2026-12-25).
  - A body too deeply nested, or not text, gets `422` without the echo of what was sent (`main.py`, every route).
  - Mark paid, add the entry, archive it, mark unpaid, restore the entry: the invoice is then unpaid with active income. Allowed, since restoring is Mihail's explicit choice; marking it paid again fits the two together.
- **Opened in LibreOffice** at the integration check: amounts and dates are read as numbers and dates. Not checked: Excel.

## Related
[[money_spec]] · [[money/10-contract2_spec]] · [[money/12-subscriptions_spec]] · [[money/13-invoices_spec]] · [[money/01-server_spec]] · [[archive_spec]] · [[clients_spec]] · [[notes-recordings_spec]] · [[2026-11-26-server-file-layout]] · [[2026-12-23-commit-before-response]] · [[2026-10-20-architecture-modular-monolith]]
