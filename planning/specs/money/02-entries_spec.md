# Sub-spec 02 — Client: entries list and the quick form

Part of [[money_spec]] (sections "What it tracks" → Entries, "Books", "Currency", "Getting data in" → By hand, "Offline"). Fills the Entries view and the entry form that [[money/00-contract_spec]] wires into the Money screen. Everything here is a local write to RxDB through `money/store.ts`, so it works offline on the phone and syncs later, like notes ([[notes_spec]], [[2026-10-21-sync-rxdb]]).

**Branch:** `feature/money-entries`, from `feature/money` after the contract is merged. Runs at the same time as 01 and 03; shares only its own region of `App.css`.

## Owned files
- `src/client/src/money/entries.ts` (new): pure rules, no React, no I/O.
- `src/client/src/money/entries_test.ts` (new).
- `src/client/src/money/pickers.ts` (new): the client and project lists for the form, with the last lists kept in `localStorage` (key `money.pickers`) for offline use. Small and tested in `money/pickers_test.ts` (storage stubbed).
- `src/client/src/screens/money/EntriesView.tsx`, `src/client/src/screens/money/EntryForm.tsx` (replace the stub bodies; keep the props).
- `src/client/src/App.css`: only inside `/* ---- Money: entries and form ---- */`.
- This sub-spec's Results.

## Forbidden files
`money/types.ts`, `money/view.ts`, `money/store.ts`, `money/api.ts`, `screens/MoneyScreen.tsx` (the contract's; if one must change, stop and report), `screens/money/{Budgets,Totals,Categories}View.tsx`, `ClientMoney.tsx` (03), `sync/**`, `layout/**`, `api/**`, `App.tsx`, `archive/**`, `clients/**`, `projects/**` (import from them, don't change them), `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages.

## Test setup
- `TEST_DATABASE=spaternum_test_money_entries` (the server suite must still pass; nothing in it changes).
- API on 8820 (`uv run --env-file .env uvicorn spaternum.main:app --port 8820`, its own `DATA_DIR` in scratch), Vite on 1462 (`pnpm vite --port 1462 --strictPort`).
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/money-entries/`.
- Checks: `pnpm test`, `pnpm build`, and the offscreen WebKit check (memory note "Check the PC app myself").

## Rules (`money/entries.ts`, pure, tested)
- `parseAmount(text) → {cents} | {error}`: accepts `12`, `12.5`, `12.50`, `12,50`, `1 234,56`. To stay unambiguous, the only thousands separator is a space (or none), and `.` or `,` is the decimal mark, followed by 1–2 digits; so `1,234.56` and `1.234,56` are refused with "Use one decimal mark, e.g. 1234.56". Refuses empty, `0`, negatives, more than 2 decimals, letters, more than the limit (`10 000 000 000.00`). Pure string work; never `parseFloat`.
- `formatCents(cents, currency) → "12.50 USD"` / EUR as `"€12.50"` (`Intl.NumberFormat` with `en`, for display only; the division by 100 is only for the string). `formatEur(cents | null)` → `"—"` when null.
- `entriesFor(entries, book, month)`: active entries of that month where `book` matches **or** `to_book` matches (a transfer shows in both books), newest `occurred_on` first, then newest `created_at`.
- `side(entry, book) → "in" | "out"`: income → in; expense → out; transfer → out in `book`, in in `to_book`.
- `monthSums(entries, book, month) → {in_eur, out_eur, waiting}`: integer sums of `eur_cents` by side for the list's footer; EUR entries without `eur_cents` yet (just written, not pulled back) count with `amount_cents`; other currencies without a rate count in `waiting`.
- `newEntry(defaults, now, id)` and `validateEntry(form, categories) → errors` (amount, currency `^[A-Z]{3}$`, date a real day, transfer needs the other book and no category/client/project; income/expense need a category of the same book that isn't hidden — an existing entry keeps its hidden category).
- `CURRENCIES`: EUR first, then USD, GBP, CHF, then the other currencies the ECB publishes, alphabetically; "Other…" lets Mihail type any 3-letter code.

## Entries view (`EntriesView.tsx`)
- The month's entries for the book in the address (`entriesFor`): date, category (or "Transfer to Personal" / "Transfer from Business"), note's first line, client/project name if set, and the amount right-aligned: `+` for in, `−` for out, in the entry's currency; under it, for a non-EUR entry, the euro value or "rate pending".
- Footer: "In €X · Out €Y" for the month, plus "N waiting for a rate" when there are some.
- **+ Entry** button (header action on the PC, a round button bottom right on the phone) → `navigate({view: "entry", id: "new"})`. Tapping a row opens it the same way with its id.
- Empty month: "No entries in December 2026."
- Loading: "Loading…" while `useEntries()` is null.

## The quick form (`EntryForm.tsx`)
On the phone it fills the screen (its own address, so Back closes it, like the calendar's event form); on the PC it shows in the main area.
- Fields, in this order, the first three enough for a quick entry: **Amount** (number keyboard: `inputMode="decimal"`), **Kind** (Expense · Income · Transfer, Expense first), **Category** (the book's non-hidden categories, by name; the last one used in that book is preselected), **Currency** (EUR by default; the last non-EUR one used is offered second), **Date** (today on the device), **Book** (from the address; for a transfer "From" and "To"), **Note**, **Client** and **Project** (optional; projects of the picked client first).
- **Save** writes with `putEntry` and closes; **Cancel** closes without writing. An existing entry also has **Archive** with an inline confirmation ("Archive this entry? Restore it from the Archive page.") → `archiveEntry`.
- Errors are shown under their field, Save stays disabled until it's valid. Nothing invalid is ever written (a bad document would block the sync queue with a `422`).
- Changing the amount, currency or date of an entry that had a rate shows "The euro value will be recalculated" under the amount.
- An entry whose category is hidden shows it as "Food (archived)" and keeps it unless changed.
- **Client and project lists** come from `listClients` / `listProjects` when online, saved to `localStorage`; offline the last saved lists are used, with "Offline: lists from <date>". Never saved before and offline → the two fields show "Needs the server once" and stay empty; the entry can still be saved. A linked client or project not in the lists (archived) shows its name via `getClient` when online, else "Client (not on this device)".

## Acceptance criteria
1. `entries_test.ts`: `parseAmount` (all the accepted and refused forms above, incl. `0`, `-1`, `1.234`, `12,5`, `1 234,56`, the limit ± 1 cent); `entriesFor` puts a transfer in both books and leaves out archived ones and other months (the last day of the month in, the first day of the next out); `side`; `monthSums` with a waiting USD entry and a fresh EUR entry; `validateEntry` cases.
2. `pickers_test.ts`: online saves; offline reads the saved lists; nothing saved + offline → empty with the flag.
3. Adding an expense on the PC with the server on 8820: it appears in the list at once and on the server (`/pull`); a USD entry shows "rate pending" until the server fills it (with `ECB_RATES_BASE` empty in dev it stays pending: expected).
4. Offline (server stopped): add, edit, archive entries; the list updates at once; start the server → they reach it.
5. Editing on two windows (latest edit wins) behaves like notes.
6. Transfer Business → Personal shows as out in Business and in in Personal.
7. `pnpm test` and `pnpm build` pass; the server suite passes on `spaternum_test_money_entries`.
8. The form is usable at 360 px wide (offscreen WebKit check, screenshot kept in scratch).

## Errors and what must keep working
- **Local write fails** (RxDB error, storage full): the form stays open with "Couldn't save on this device: <error>"; nothing is lost from the fields.
- **Server refuses a push** (`422`): the existing red sync warning under the header names Money entries; the entry stays on the device. (Shouldn't happen: the form validates first.)
- **An archived entry edited on another device**: the server returns its row and the entry leaves this device (the calendar pattern).
- Notes, Calendar and the rest of the app work as before; Money's other views (03) are untouched.

## Edge cases
Currency typed in lower case → upper-cased; unknown 3-letter code → allowed, shows "rate pending" forever (01 can't find it), with the hint "The ECB doesn't publish this currency" once `GET /rates/status` shows the ECB has days after the entry (online only; skip offline). A date far in the future → allowed (pending until then). Month switch in the tool panel keeps the book.

## Out of scope
Budgets, totals, categories editing (03); import, invoices, subscriptions ([[money_spec]] "Not built in this run"). Search and filters within entries.

## Choices made overnight (new UI text for Mihail to confirm)
- Button "+ Entry"; kinds "Expense · Income · Transfer"; "rate pending"; "N waiting for a rate"; "Transfer to Personal" / "Transfer from Business"; "Archive this entry? Restore it from the Archive page."; "Offline: lists from <date>"; "Needs the server once".
- Amounts: `.` or `,` as decimal mark, space as thousands separator (Portuguese and English habits both work); at most 2 decimals.
- Last-used category per book and last non-EUR currency remembered in `localStorage` (`money.lastUsed`).

## Results (2026-12-23)
- Built: `money/entries.ts` (parsing, formatting, list, sums, form rules, last used, ECB hint) with 62 tests; `money/pickers.ts` with 9 tests; `EntriesView`, `EntryForm`, the CSS section. Client 439 tests, server 353, `tsc` and `build` green.
- Checked in offscreen WebKit against a local server on 8820 (PC 1200 px, phone 360 and 400 px): adding an expense (on `/pull` at once), USD "rate pending" then the euro value once set by SQL, the transfer out in Business / in in Personal, "The euro value will be recalculated", Back with unsaved changes asks, inline Archive, offline add/edit/archive with "Offline: lists from …", all reaching the server once it was back.
- Not checked live: two windows (same RxDB path as notes), a failing local write, the ECB hint (stub status has no `latest_day`; unit-tested).
- Choices: "+ Entry" sits in a bar at the top of the list on the PC (the header belongs to `MoneyScreen`, forbidden); a new entry's date is today in the month shown, else that month's 1st; no category preselected when none was used; Back with unsaved changes asks "Unsaved changes" (Save · Discard · Keep editing), Cancel discards; picking a project fills an empty client; rows show no name for a client/project not in the lists; the ECB hint is shown in the form only. New text: "Pick a category", "No categories on this device yet", amount errors ("Type an amount", "Must be more than 0", "At most 2 decimals", "Type a number, e.g. 12.50", "At most 10 000 000 000.00"), "Couldn't save on this device: …", "This entry isn't on this device…", "This entry was archived on another device…".
- Fixed 2026-12-23: the sync warning names "Money entries" and "Money categories" (`sync/status.ts`). The form refuses a note with a NUL or half an emoji pair ("The note has a character that can't be saved (remove what was pasted)"), as the server would, so a paste never stalls the sync queue. If the local database can't open, the Money screen says "Money couldn't open its data on this device: … Reload the app to try again." above the view instead of only "Loading…". `formatEur` gives "—" for anything that isn't whole cents (a float), not a float's text.


## Related
[[money_spec]] · [[money/00-contract_spec]] · [[money/01-server_spec]] · [[money/03-reports_spec]] · [[notes_spec]] · [[calendar_spec]] · [[ui-design_spec]] · [[2026-10-21-sync-rxdb]] · [[2026-10-20-offline-latest-write-wins]]
