# Sub-spec 03 — Client: budgets, totals, categories, and money on the client's page

Part of [[money_spec]] (sections "What it tracks" → Per client and project, Budgets; "Decided 2026-12-22" → Categories). Fills the Budgets, Totals and Categories views and the client page's money box that [[money/00-contract_spec]] creates as stubs. Budgets and totals are **online only** (server calls through `money/api.ts`); categories are a local RxDB write (they sync, so the form has them offline).

**Branch:** `feature/money-reports`, from `feature/money` after the contract is merged. Runs at the same time as 01 and 02; shares only its own region of `App.css`.

## Owned files
- `src/client/src/money/reports.ts` (new): pure display rules. `src/client/src/money/reports_test.ts` (new).
- `src/client/src/money/categories.ts` (new): pure rules for categories (sort, duplicate name check, new/rename/archive/restore as the row to write). `src/client/src/money/categories_test.ts` (new).
- `src/client/src/screens/money/BudgetsView.tsx`, `TotalsView.tsx`, `CategoriesView.tsx`, `ClientMoney.tsx` (replace the stub bodies; keep the props).
- `src/client/src/screens/ClientsScreen.tsx`: **only** one import and one `<ClientMoney clientId={clientId} />` in `ClientScreen`, after the projects list (in the right panel on the PC, below on the phone, wherever the projects list is). Nothing else.
- `src/client/src/App.css`: only inside `/* ---- Money: budgets, totals, categories ---- */`.
- This sub-spec's Results.

## Forbidden files
`money/types.ts`, `view.ts`, `store.ts`, `api.ts`, `screens/MoneyScreen.tsx` (the contract's; if one must change, stop and report), `screens/money/EntriesView.tsx`, `EntryForm.tsx`, `money/entries.ts` (02 — if 03 needs `formatCents`, it writes its own small `formatEur` in `reports.ts`; the duplicate is merged later), `screens/ProjectScreen.tsx`, `ProjectTabs.tsx`, `ProjectsScreen.tsx` (agile-dashboard and ai-menu change them tonight), `sync/**`, `layout/**`, `api/**`, `App.tsx`, `archive/**`, `clients/**`, `projects/**` (import only), `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages.

## Test setup
- `TEST_DATABASE=spaternum_test_money_reports`.
- API on 8801 (the contract's range, free once the contract is done; `uv run --env-file .env uvicorn spaternum.main:app --port 8801`), Vite on 1463 (`pnpm vite --port 1463 --strictPort`).
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/money-reports/`.
- Until 01 is merged, the server answers the contract's stubs (empty budgets, zero totals). Test the views against those and against hand-made responses in unit tests; the real numbers are checked after the merge (see "Build plan" in [[money_spec]]).
- Checks: `pnpm test`, `pnpm build`, the offscreen WebKit check.

## Rules (`money/reports.ts`, pure, tested)
- `formatEur(cents)` → `"€1,234.50"` (display only).
- `budgetState(limit, used) → {percent, state: "ok" | "near" | "over"}`: near from 80 %, over above 100 %; integer maths (`used * 100 / limit`, floored), no floats in the comparison.
- `budgetRows(budgets, categories)`: by name; hidden ones last with "(archived)".
- `totalsRows(bookTotals, names)`: the three lists with names (category names from RxDB; client and project names from `listClients` / `listProjects`, archived ones via `getClient`), "No category", "Unknown client" fallbacks; net = income − expense.
- `rangeFor(choice, month)`: "This month" (the month in the address), "This year", "All time" → `{from, to}` dates.
- `waitingNote(n)`: `""`, "1 entry waiting for a rate is not counted", "N entries waiting for a rate are not counted".

## Budgets view (`BudgetsView.tsx`, online)
- For the book and month in the address: each category with a limit: name, a bar (used / limit, colours from the UI spec: accent, then warning near, error over), "€120 of €300", and "N waiting" if any.
- **Set a budget:** a row at the bottom with the book's categories without a limit and an amount field → `setBudget`. Tapping a budget opens an inline editor: change the amount, or **Remove limit** (`null`).
- Amount input reuses the same rules as entries (integer cents from text); if 02's `parseAmount` isn't merged yet, accept whole euros and cents with `.` or `,` here with a local helper (merged later).

## Totals view (`TotalsView.tsx`, online)
- Range switch: This month · This year · All time. For the book in the address: Income, Expenses, Net; Transfers in / out on their own line; then three lists: by category, by client, by project (income, expense, net per row). A client row links to its page (`/clients/<id>`); a project row links to `/projects/<id>`.
- Under the numbers: the waiting note and, from `GET /rates/status`, "ECB rates: last day <date>" or "ECB rates unavailable: <error>" when there's an error.

## Categories view (`CategoriesView.tsx`, local, works offline)
- The book's categories by name, each with **Rename** (inline) and **Archive**; **New category** at the bottom. "Show archived" lists hidden ones with **Restore**.
- Archive needs no question (nothing is lost; it's restored here), but the row says "Archived. Entries keep it." for a few seconds.
- A name already used by another active category in the same book (case-insensitive, trimmed) → refused with "Business already has “Food”."; an empty name → refused. Writes through `putCategory`.

## The client page (`ClientMoney.tsx`)
- A small box "Money" on the client's page: this year's Income, Expenses and Net per book (only books with something), from `getClientTotals` (range: this year), plus "All time" as a toggle. Online only.
- Offline or server error → the box says "Money totals need the server" with Retry; it never breaks the client page (errors stay inside the box).
- **The project page gets the same box later**: `ProjectScreen.tsx` is changed tonight by agile-dashboard and ai-menu. The server route (`/totals/projects/{id}`) and `getProjectTotals` already exist; adding it is one component and one line after those merge ([[money_spec]] "Not built in this run").

## Acceptance criteria
1. `reports_test.ts`: `budgetState` at 0 %, 79 %, 80 %, 100 %, 101 % and a zero-used case; `totalsRows` with a null category, an archived client, an unknown project; `rangeFor` across a year end; `waitingNote`.
2. `categories_test.ts`: duplicate check (case and spaces), rename, archive/restore rows (`hidden` flips, `updated_at` set, book never changes).
3. Against the contract's stubs: Budgets shows "No budgets in Business yet." and the set row; Totals shows zeros; nothing crashes.
4. Server stopped: Budgets and Totals show "Budgets need the server" / "Totals need the server" with Retry; Categories still works and syncs later; the client page loads and its money box shows the offline text.
5. After 01 is merged (checked by the orchestrator's integration step): budgets used and totals match the server's numbers for a small set of entries incl. a transfer and a waiting USD entry.
6. `pnpm test` and `pnpm build` pass; the server suite passes on `spaternum_test_money_reports`.
7. The views are usable at 360 px wide (offscreen WebKit check).

## Errors and what must keep working
- Every server call: offline → the "needs the server" text + Retry; `4xx`/`5xx` → the server's message; a rejected token → settings (the existing rule in `api/client.ts`).
- The client page's existing parts (name, notes, projects, archive) work exactly as before, also when the money box fails.
- Entries (02) and the rest of the app are untouched.

## Edge cases
A category archived while it has a budget → still listed with "(archived)"; month with no entries → zeros; a budget limit smaller than what's used → "over" with the amount over shown ("€40 over").

## Out of scope
The project page's box (later, see above); charts; yearly summary and export ([[money_spec]] "Not built in this run").

## Choices made overnight (new UI text for Mihail to confirm)
- "No budgets in Business yet."; "€120 of €300"; "€40 over"; "Remove limit"; "Show archived"; "Archived. Entries keep it."; "Business already has “Food”."; range names "This month · This year · All time"; "Budgets need the server" / "Totals need the server" / "Money totals need the server"; "ECB rates: last day <date>" / "ECB rates unavailable: <error>".
- Budget warning from 80 %.
- Client page box shows this year by default.

## Results
- **After the live check (2026-12-23):** a new budget didn't show after Set, because the view read the list again right away and the server commits after answering (see `fix/commit-before-response`). Now `PUT /api/money/budgets/{id}` takes an optional `month` (default: the current month) and the view puts the answer straight into its list (`replaceBudget` in `money/reports.ts`, tested); no second read.
(2026-12-23, `feature/money-reports`)
- Built as listed: `money/reports.ts` and `money/categories.ts` with tests (`pnpm test`: 427 passing, 30 files), the four views, and one line plus one import in `ClientsScreen.tsx`. The money box sits at the end of the projects list, so it shows on both the active and the archived client page. `pnpm exec tsc --noEmit`, `pnpm build` and the whole server suite on `spaternum_test_money_reports` (353) pass.
- Checked in offscreen WebKit at 1100 px and 400 px against stubbed answers in the contract's shapes: budgets (set, edit, Remove limit, over/near, waiting, archived category), totals (three ranges, both books, an empty month, an archived client, an unknown project, rate error, offline, `500`), categories (duplicate refused, rename, archive notice, restore, offline add), the client box (this year / all time, no money, offline + Retry), and Back from a client link to Totals. No console errors or unhandled rejections.
- Extra helpers beyond the rule list: `parseEuros` (local, until 02's `parseAmount`), `centsInput`, `categoriesWithoutBudget`, `partyBooks`, `partyIds`, `categoryNames`, `rateStatusText`, `moneyError`.
- **Near the limit:** there's no warning token in [[ui-design_spec]], so "near" keeps the accent with light stripes (as the calendar does for tentative events) and adds "N % used". Over uses `--error`. A real `--warn` token is still to be proposed.
- More UI text: "Set a budget", "€ per month", "Type an amount in euros, like 300 or 12,50.", "Every category in Business has a budget." / "No categories in Business yet.", "€180 left", "N % used", "Budgets need the server — nothing was saved.", "No entries in this range.", "Every entry", "Transfers in … · out …", "No category / No client / No project / Unknown category", "Hide archived", "Nothing archived in Business.", "A category needs a name.", "Rename that one first.", "No money yet." / "No money this year.", "Money totals couldn't be shown."
- The Totals range is remembered for the app session (`sessionStorage`), because the address belongs to the contract. Rows in a list are sorted by name, with fallback rows last. A negative net shows a minus sign but no red (red is only for errors).
- Fix round 2026-12-23 (recorded from the code): "This year" is the year of the month shown in the address, not the device's current year; category names are saved with inner spaces collapsed ("Food  out" → "Food out") and compared that way, case ignored; when the totals answer has no row for the book, the view says "No totals for {book}.". Budgets read amounts with 02's `parseAmount` (through `amountCents`; `€40` and `40 €` are fine, so is `1 234,50`) and show euros with `entries.ts`'s `formatEur`: `reports.ts` no longer has its own `parseEuros` / `formatEur`. A category name with a NUL or half an emoji pair is refused ("The name has a character that can't be saved (remove what was pasted).").

## Related
[[money_spec]] · [[money/00-contract_spec]] · [[money/01-server_spec]] · [[money/02-entries_spec]] · [[clients_spec]] · [[projects_spec]] · [[ui-design_spec]] · [[2026-10-21-sync-rxdb]]
