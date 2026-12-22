# Spec — Money workspace (draft)

Status: **draft**. What's decided is below. How bank data comes in is still open.

## What and why
A top-level workspace for Mihail's money, **business and personal**, kept apart (Mihail, 2026-12-22). It shows where money comes from and goes, what each client and project earns and costs, and what's coming up (subscriptions, unpaid invoices).

## Books
Two **books**, Business and Personal. Every entry belongs to one, and totals, budgets and reports are per book. A transfer between them (e.g. paying himself) is one entry that shows in both.

## What it tracks (Mihail, 2026-12-22: "for now that sounds fair")
- **Entries:** income and spending with date, amount, currency, category, book, a note, and optionally a client and project (by ID, [[2026-10-20-architecture-modular-monolith]]).
- **Per client and project:** totals of what each earned and cost, shown on the client's and project's pages too.
- **Budgets:** a monthly limit per category and book, with how much is used.
- **Subscriptions:** recurring costs with amount, period and next renewal. Renewals could show in the calendar (open question).
- **Invoices:** invoices made in certified software are **tracked here, not issued**. In Portugal, legal invoices must come from certified software or the Finanças portal (Mihail agrees, 2026-12-22). Each one has number, client, amount, date, due date, status (sent / paid / overdue) and the PDF attached. A paid invoice can become an income entry.

## Currency (Mihail, 2026-12-22: euros mostly, maybe US dollars)
- Every entry keeps the **currency it really happened in** (EUR, USD, and any other ISO code, so a later one needs no change).
- Totals and reports are in **euros**. Other currencies are converted at the **ECB's daily reference rate** for the entry's date. That rate is free, published every working day, and covers USD. The rate used is stored with the entry, so old totals don't move when rates change.
- Entries imported from a bank already come in the account's currency.

## Getting data in — options (open question)
Mihail asked for more information (2026-12-22):
- **By hand:** a quick form. Always there, also for cash.
- **Bank CSV import:** every Portuguese bank's online banking exports movements. Each bank's columns get mapped once, and repeat imports skip entries already there. Free, works with every bank, but it's manual (e.g. once a month).
- **Live bank connection (PSD2 open banking):** the app reads movements by itself. The free option that used to be standard, GoCardless Bank Account Data (Nordigen), has **closed to new sign-ups**. The main replacement is **Enable Banking**: its "restricted applications" let "anyone build with Enable Banking using their own bank accounts for personal use" ([changelog, Oct 2026](https://enablebanking.com/blog/2026/16/11/changelog-october-2026-675wa)). Its Portugal list names CGD, Millennium BCP, Santander Totta, Novo Banco, BPI and Montepio ([Portugal](https://enablebanking.com/docs/markets/pt/)). **Not confirmed:** whether restricted access is free and on what conditions (third-party guides say free up to about 100 uses, then pay-per-use; the pricing page wasn't reachable), and whether ActivoBank and Revolut are covered. PSD2 consent has to be renewed with the bank every 90 to 180 days.
- **Suggestion:** CSV import and the form first. Try Enable Banking with one account as a small spike, and add it only if it's really free for this use.

## Investments (suggestion, not decided)
Investments belong **in this workspace, not in Tools**: they're money, they need the same currency handling, and the totals ("what I own") belong next to the rest. They'd be a later part:
- **holdings** (stocks, ETFs, funds, crypto, savings certificates)
- **buys and sells** as entries
- **value** from price data
- **gains**, which also matter for the IRS tax return

Open: which kinds of investment, where prices come from, and whether broker exports (CSV) are imported.

## Open questions
- **Bank data:** hand and CSV only, or also a live connection (after an Enable Banking spike)?
- **Which banks and accounts**, to map the CSV formats?
- **Categories:** a fixed starting list, or Mihail's own from the start?
- **Subscriptions in the calendar** as events, or only listed here?
- **Investments:** in this workspace as a later part? Which kinds?
- **Taxes:** any help for the IRS return (e.g. income per category for the self-employed), or only exports?
- **Offline:** online only like Projects, or offline like notes, for entering spending on the go?

## Out of scope (for now)
- Issuing legal invoices.
- Paying or moving money from the app.
- Several users or shared budgets.
- Accounting (double-entry books, VAT returns). That's the accountant's or certified software's job.

## Related
[[tasks]] · [[PRD]] · [[clients_spec]] · [[projects_spec]] · [[calendar_spec]] · [[2026-10-20-architecture-modular-monolith]]
