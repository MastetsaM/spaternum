# Spec — Money workspace (draft)

Status: **part 1 is built** and in `main` since 2026-12-23: books, categories, entries with the quick form (offline on the phone), currencies with the ECB rate, transfers, budgets, totals per client and project, archiving entries. **Part 2 is built** (2026-12-25, see "Build plan (part 2)" and [[run-2026-12-25]]; the checks on the phone are still to do): subscriptions with their calendar layer, invoices, the yearly summary with CSV export. The rest waits ("Not built in this run"). Design decided 2026-12-22 (see "Decided 2026-12-22"). Before the CSV import is built, Mihail provides one sample export from each bank. The Enable Banking spike comes later and doesn't block anything else.

## What and why
A top-level workspace for Mihail's money, **business and personal**, kept apart (Mihail, 2026-12-22). It shows where money comes from and goes, what each client and project earns and costs, and what's coming up (subscriptions, unpaid invoices).

## Books
Two **books**, Business and Personal. Every entry belongs to one, and totals, budgets and reports are per book. A transfer between them (e.g. paying himself) is one entry that shows in both.

## What it tracks (Mihail, 2026-12-22: "for now that sounds fair")
- **Entries:** income and spending with date, amount, currency, category, book, a note, and optionally a client and project (by ID, [[2026-10-20-architecture-modular-monolith]]).
- **Per client and project:** totals of what each earned and cost, shown on the client's and project's pages too.
- **Budgets:** a monthly limit per category and book, with how much is used.
- **Subscriptions:** recurring costs with amount, period and next renewal. Renewals show as a switchable **layer in the calendar** ([[calendar_spec]]); they're still managed here.
- **Invoices:** invoices made in certified software are **tracked here, not issued**. In Portugal, legal invoices must come from certified software or the Finanças portal (Mihail agrees, 2026-12-22). Each one has number, client, amount, date, due date, status (sent / paid / overdue) and the PDF attached. A paid invoice can become an income entry.

## Currency (Mihail, 2026-12-22: euros mostly, maybe US dollars)
- Every entry keeps the **currency it really happened in** (EUR, USD, and any other ISO code, so a later one needs no change).
- Totals and reports are in **euros**. Other currencies are converted at the **ECB's daily reference rate** for the entry's date; on a weekend or holiday, the last rate published before it (2026-12-23). An entry is never blocked by a missing rate: it is saved without one and the server fills it in once the ECB has published it ([[money/01-server_spec]]). That rate is free, published every working day, and covers USD. The rate used is stored with the entry, so old totals don't move when rates change.
- Entries imported from a bank already come in the account's currency.

## Getting data in — options
Mihail asked for more information (2026-12-22):
- **By hand:** a quick form. Always there, also for cash.
- **Bank CSV import:** every Portuguese bank's online banking exports movements. Each bank's columns get mapped once, and repeat imports skip entries already there. Free, works with every bank, but it's manual (e.g. once a month).
- **Live bank connection (PSD2 open banking):** the app reads movements by itself. The free option that used to be standard, GoCardless Bank Account Data (Nordigen), has **closed to new sign-ups**. The main replacement is **Enable Banking**: its "restricted applications" let "anyone build with Enable Banking using their own bank accounts for personal use" ([changelog, Oct 2026](https://enablebanking.com/blog/2026/16/11/changelog-october-2026-675wa)). Its Portugal list names CGD, Millennium BCP, Santander Totta, Novo Banco, BPI and Montepio ([Portugal](https://enablebanking.com/docs/markets/pt/)). **Not confirmed:** whether restricted access is free and on what conditions (third-party guides say free up to about 100 uses, then pay-per-use; the pricing page wasn't reachable), and whether ActivoBank and Revolut are covered. PSD2 consent has to be renewed with the bank every 90 to 180 days.
- **Suggestion:** CSV import and the form first. Try Enable Banking with one account as a small spike, and add it only if it's really free for this use.

## Investments (a later part, decided 2026-12-22)
Investments belong **in this workspace, not in Tools**: they're money, they need the same currency handling, and the totals ("what I own") belong next to the rest. They'd be a later part:
- **holdings** (stocks, ETFs, funds, crypto, savings certificates)
- **buys and sells** as entries
- **value** from price data
- **gains**, which also matter for the IRS tax return

Open: which kinds of investment, where prices come from, and whether broker exports (CSV) are imported.

## Decided 2026-12-22 (Mihail followed the recommendations)
- **Bank data:** the quick form and **bank CSV import** first. A small Enable Banking spike with one account comes later; the live connection is added only if it's really free for this use.
- **Banks:** **CGD, Revolut and N26**. Each one's CSV columns get mapped once, from a sample export Mihail provides.
- **Categories:** a short **starting list per book** that Mihail can rename, add to or remove from (e.g. Business: software, hardware, travel, taxes; Personal: food, home, transport, health). "Remove" means **archive** (2026-12-23): the app deletes nothing, and an entry keeps its category, shown as archived ([[money/00-contract_spec]]).
- **Subscriptions:** renewals are a switchable layer in the calendar, the same kind of layer as social media posts ([[social-media_spec]]).
- **Investments:** a later part of this workspace, after entries, budgets and invoices work. Which kinds, where prices come from and broker imports are decided when that part gets its spec.
- **Taxes:** a **yearly summary** per book and category (income, costs, invoices) and **CSV/PDF export** for Mihail or the accountant. The app doesn't calculate tax rules.
- **Offline:** **entries work offline** on the phone and sync later, like notes ([[notes_spec]]). Budgets, invoices, imports and reports are online only, like Projects. **Categories sync too** (2026-12-23), because the quick form needs them offline. **Subscriptions sync too** (2026-12-25), because their renewals show in the calendar, which works offline ([[calendar_spec]]).

## Open questions
None for the design. Still needed before the import is built: a sample CSV export from CGD, Revolut and N26.

## Spec against code (2026-12-23)
Checked before part 1 was split. Fixed in this spec where the code is clearly right:
- **"Remove" a category:** the app deletes nothing, and an archived synced row leaves every device, so entries would lose their category's name. → Archive = a `hidden` flag that stays on devices, restored on Money's Categories view, not the Archive page.
- **Categories offline:** the spec said only entries work offline, but the quick form needs categories on the phone. → Categories sync too.
- **ECB rate on weekends and holidays:** the ECB publishes only on working days. → The last rate before the date (at most 7 days old); a missing rate never blocks saving.
- **Clients and projects are online only** (no sync), so the offline form can't ask the server for them. → The form keeps the last lists on the device.
- **Archived entries:** the spec was silent; notes come back when edited, calendar events are locked. → Entries follow the calendar (locked until restored from the Archive page).
- **Totals on the project page:** `ProjectScreen.tsx` is being changed tonight by agile-dashboard and ai-menu. → Built later; the server route is ready.
- [[archive_spec]] gains the type `entry` (01 updates it).

## Part 1 — what goes where
| Item | Sub-spec |
|---|---|
| Tables, sync models, routes' shapes, RxDB collections, rail entry, route, screen frame, address rules, local store | [[money/00-contract_spec]] |
| Books (Business, Personal) | [[money/00-contract_spec]] (fixed values); shown by 02 and 03 |
| Categories: starting list | [[money/00-contract_spec]] (migration) |
| Categories: rename, add, archive, restore | [[money/03-reports_spec]] (client), [[money/01-server_spec]] (sync rules) |
| Entries and the quick form, offline on the phone | [[money/02-entries_spec]] |
| Currency per entry; ECB rate stored on the entry | [[money/01-server_spec]] (fetch, cache, trigger, filler); [[money/02-entries_spec]] ("rate pending") |
| Money representation (cents, rounding, no floats) | [[money/00-contract_spec]] |
| Transfers between books | [[money/00-contract_spec]] (model rule), [[money/01-server_spec]] (totals), [[money/02-entries_spec]] (both books) |
| Budgets: monthly limit per category and book, used amount | [[money/01-server_spec]], [[money/03-reports_spec]] |
| Totals per client and per project in Money | [[money/01-server_spec]], [[money/03-reports_spec]] |
| Totals on the client's page | [[money/03-reports_spec]] (`ClientMoney`) |
| Archiving entries through the Archive page | [[money/01-server_spec]] (list, restore, lock), [[money/02-entries_spec]] (Archive button), [[money/00-contract_spec]] (filter) |

## Spec against code (2026-12-25)
Checked before part 2 was split. Fixed here where the code is clearly right:
- **Status line:** part 1 was described as being built; it's in `main`.
- **"Invoices need file storage on the server":** the server already stores files (recordings, `notes/audio.py`), and the backup covers the whole folder. Invoices use the same way of writing files ([[money/11-server2_spec]]).
- **Subscriptions offline:** the spec didn't say. Decided from its own rules: only budgets, invoices, imports and reports are online only, and the calendar that shows the renewals works offline. → Subscriptions sync.
- **Overdue** depends on today's date, so it can't be stored. → Derived from the due date and the paid date.
- **Invoices per category:** the summary is "per book and category (income, costs, invoices)", but an invoice has no category. → Invoices are summed per book, paid and unpaid; categories hold income and costs.
- **Yearly summary:** Totals → This year already shows the year per book and category. → Invoices and the export are added there, not in a new view.
- **Archive filter "Money"** shows only entries. → Renamed "Money entries", next to "Subscriptions" and "Invoices".
- **Totals on the project page** waited for two merges that are done. Still not built (below).
- **A bug found on the way, not a spec matter:** `App.css` misses a `}` after part 1's last section, so the AI page's styles apply only on the phone. The part 2 contract needs it fixed ([[money/10-contract2_spec]]).

## Part 2 — what goes where
| Item | Sub-spec |
|---|---|
| Tables, models, route shapes, RxDB collection, addresses, links, shared form pieces, archive filters | [[money/10-contract2_spec]] |
| Subscriptions: list, form, period, next renewal | [[money/12-subscriptions_spec]] (criteria 1–5) |
| Subscriptions: archived = locked, restore | [[money/11-server2_spec]] (criterion 1) |
| Renewals as a switchable calendar layer | [[money/12-subscriptions_spec]] (criteria 6–9) |
| Invoices: number, client, amount, date, due date | [[money/11-server2_spec]] (2–4), [[money/13-invoices_spec]] (3, 8, 9) |
| Status sent / paid / overdue | [[money/11-server2_spec]] (5), [[money/13-invoices_spec]] (1, 4, 5) |
| The PDF attached | [[money/11-server2_spec]] (8), [[money/13-invoices_spec]] (2, 7) |
| A paid invoice becomes an income entry | [[money/11-server2_spec]] (5, 6), [[money/13-invoices_spec]] (5, 6) |
| Yearly summary per book and category | part 1's Totals; invoices: [[money/11-server2_spec]] (9), [[money/13-invoices_spec]] (10) |
| CSV export | [[money/11-server2_spec]] (10, 11), [[money/13-invoices_spec]] (10) |
| Archiving subscriptions and invoices | [[money/11-server2_spec]] (1, 12), [[money/10-contract2_spec]] (filters) |

## Not built in this run
- **Bank CSV import (CGD, Revolut, N26):** needs Mihail's sample exports to map the columns.
- **Enable Banking spike:** needs Mihail's bank login and a check that it's free.
- **Investments:** kinds, price sources and broker imports are undecided.
- **PDF export:** needs a package, which is Mihail's choice. The CSV covers the accountant until then.
- **Totals on the project page:** nothing blocks it any more (the route and `getProjectTotals` exist), but it wasn't asked for in this run.
- **A manual rate** for a currency the ECB doesn't quote: such entries and invoices wait and are left out of totals (see Open for Mihail).

## Open for Mihail
- The starting categories and all new UI text: listed under "Choices made overnight" in each sub-spec.
- **Refunds:** an amount is always positive; a refund is entered as income in the same category for now. Should a refund reduce the category's spending (and the budget's used amount) instead?
- **Currencies the ECB doesn't quote** (e.g. crypto, AOA): allow typing a rate by hand?
- **3-decimal currencies** (KWD, BHD) are rounded to 2 decimals: fine?
- **Budgets:** one limit that applies to every month. Is a per-month limit (e.g. December higher) needed?
- **Transfers** are kept out of income and expenses (own line). Should paying himself count as a Business cost?
- Six sections in the phone's bottom bar (Home, Tools, Clients, Money, Projects, AI): check it still reads well.

From part 2 (nothing here blocks the build):
- **Subscriptions → entries:** should a renewal offer to add its expense entry? Now it only shows the date.
- **Weekly subscriptions:** the period is a number of months. Needed?
- **Renewals in the calendar's month view:** shown, although month shows only Busy events; no dots in the year view. Right?
- **CSV:** three files (summary, entries, invoices), `;` and a decimal comma, English column names. Does the accountant want something else?
- **Refunds** (above) also affect the yearly summary: entered as income, a refund makes both income and costs higher than they were.
- All new UI text: "Choices made in this run" in each part 2 sub-spec.

## Out of scope (for now)
- Issuing legal invoices.
- Paying or moving money from the app.
- Several users or shared budgets.
- Accounting (double-entry books, VAT returns). That's the accountant's or certified software's job.

## Build plan (2026-12-23, part 1)
1. **Contract** — `feature/money-contract`, alone ([[money/00-contract_spec]]). Starts after `feature/money` is rebased on `main` if agile-dashboard has merged; otherwise it rebases after. Merged into `feature/money`.
2. **Three tracks at the same time**, each branched from `feature/money` after the contract merge, each in its own worktree, folders and test database:
   - `feature/money-server` — [[money/01-server_spec]] (server only).
   - `feature/money-entries` — [[money/02-entries_spec]] (client: entries, form).
   - `feature/money-reports` — [[money/03-reports_spec]] (client: budgets, totals, categories, client page).
   They share no file except their own marked sections of `App.css`.
3. **Merge order into `feature/money`:** server, then entries, then reports (reports may use `parseAmount` from entries once it's there). After each merge: whole server suite, `pnpm test`, `pnpm build`.
4. **Integration check** on `feature/money`: real numbers end to end (an EUR, a USD with a fixture-filled rate, a transfer, a budget, a client total), offline entry on the phone build or offscreen WebKit, Archive page restore. Compare code against this spec and the sub-specs; report any mismatch.
5. **Review and security pass** (code vs spec; bad input never `500`; no network in tests; nothing reaches the ECB with personal data).
6. Merged into `main` only after Mihail's check (git workflow, [[2026-10-20-git-workflow]]); ai-menu may merge before, in which case `feature/money` rebases (`Layout.tsx` SECTIONS, `App.tsx`, `main.py`: keep both sides).

**Shared files** (all changed by the contract only, a line or two each): server `main.py`, `migrate.py`, `archive/__init__.py`, `sync.py` (`Decimal` → string), `tests/conftest.py` (no ECB in tests), `.env.example`; client `App.tsx` (one route), `layout/Layout.tsx` (one section), `sync/db.ts` (two collections), `archive/archive.ts` (one filter), `App.css` (two empty sections), `api/schema.ts` (generated), `src/CONTEXT.md`. The one exception: 03 adds one line to `ClientsScreen.tsx`, which neither agile-dashboard nor ai-menu changes.

## Build plan (2026-12-25, part 2)
1. **Contract** — `feature/money-2-contract`, alone ([[money/10-contract2_spec]]), from `feature/money-2`. `fix/overnight-bugs` comes first if it's ready: it may change `App.css`, `TotalsView.tsx` and `calendar/store.ts`.
2. **Three tracks at the same time**, each from `feature/money-2` after the contract merge, in its own worktree and test database:
   - `feature/money-2-server` — [[money/11-server2_spec]] (server only).
   - `feature/money-2-subscriptions` — [[money/12-subscriptions_spec]] (client: subscriptions, calendar layer).
   - `feature/money-2-invoices` — [[money/13-invoices_spec]] (client: invoices, the year, CSV).
3. **Merge order:** server, subscriptions, invoices. After each: the whole server suite, `pnpm test`, `pnpm build`.
4. **Integration check** on a real local server: an invoice from new to paid to income entry with its PDF, in EUR and USD; a monthly subscription on the 31st in the calendar, offline too; the three CSV files opened in LibreOffice; restoring each new type from the Archive page.
5. **Review and security pass**, then one fix round ([[process]]).
6. **Device check with Mihail** (on the board): the PDF picker, the PDF on screen and the CSV save dialog on the phone. Saving a file through Android's dialog hasn't been used in the app before.

**Shared files:** all changed by the contract only. `App.css` is the one file two tracks edit, each only inside its own sections: 12 has "Money: subscriptions" and "Calendar: layers", 13 has "Money: invoices and year".

## Related
[[tasks]] · [[PRD]] · [[clients_spec]] · [[projects_spec]] · [[calendar_spec]] · [[2026-10-20-architecture-modular-monolith]] · [[social-media_spec]] · [[notes_spec]] · [[archive_spec]] · [[money/00-contract_spec]] · [[money/01-server_spec]] · [[money/02-entries_spec]] · [[money/03-reports_spec]] · [[money/10-contract2_spec]] · [[money/11-server2_spec]] · [[money/12-subscriptions_spec]] · [[money/13-invoices_spec]] · [[process]] · [[2026-10-20-git-workflow]]
