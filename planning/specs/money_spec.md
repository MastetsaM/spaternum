# Spec — Money workspace (draft)

Status: **part 1 is being built** (2026-12-23, overnight, see "Build plan"): books, categories, entries with the quick form (offline on the phone), currencies with the ECB rate, transfers, budgets, totals per client and project, archiving entries. The rest waits ("Not built in this run"). Design decided 2026-12-22 (see "Decided 2026-12-22"). Before the CSV import is built, Mihail provides one sample export from each bank. The Enable Banking spike comes later and doesn't block the first build.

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
- **Offline:** **entries work offline** on the phone and sync later, like notes ([[notes_spec]]). Budgets, invoices, imports and reports are online only, like Projects. **Categories sync too** (2026-12-23), because the quick form needs them offline.

## Open questions
None for the design. Still needed before the import is built: a sample CSV export from CGD, Revolut and N26.

## Out of scope (for now)
- Issuing legal invoices.
- Paying or moving money from the app.
- Several users or shared budgets.
- Accounting (double-entry books, VAT returns). That's the accountant's or certified software's job.

## Related
[[tasks]] · [[PRD]] · [[clients_spec]] · [[projects_spec]] · [[calendar_spec]] · [[2026-10-20-architecture-modular-monolith]] · [[social-media_spec]] · [[notes_spec]]
