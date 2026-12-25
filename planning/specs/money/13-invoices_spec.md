# Sub-spec 13 — Client: invoices, the year in Totals, CSV export

Part of [[money_spec]] (sections "What it tracks" → Invoices; "Decided 2026-12-22" → Taxes, Offline). Fills the Invoices view, the invoice form and the yearly part of Totals that [[money/10-contract2_spec]] wires in. **Online only** by decision: every read and write is a server call through `money/api.ts`.

**Branch:** `feature/money-2-invoices`, from `feature/money-2` after the contract is merged. Runs at the same time as 11 and 12; shares only `App.css`, each in its own sections.

## Owned files
- `src/client/src/money/invoices.ts`, `invoices_test.ts` (new): pure rules.
- `src/client/src/screens/money/InvoicesView.tsx`, `InvoiceForm.tsx`, `YearSummary.tsx` (replace the stub bodies; keep the props), `InvoicePdf.tsx` (new).
- `src/client/src/App.css`: only "Money: invoices and year".
- This sub-spec's Results.

## Forbidden files
`money/{types,view,store,api,entries,reports,saveFile}.ts`, `screens/money/form.tsx`, `EntryForm.tsx`, `TotalsView.tsx`, `MoneyScreen.tsx`, `ProjectReader.tsx`, `clients/**` (import only; if one must change, stop and report), every subscription and calendar file (12), `sync/**`, `api/**`, `src-tauri/**`, `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages.

## Test setup
`TEST_DATABASE=spaternum_test_money2_invoices`; API on 8833 with its own `DATA_DIR`, Vite on 1473; scratch subfolder `money2-invoices/`. Until 11 is merged the server answers the contract's sample. Test the views with stubbed answers in the contract's shapes; real numbers are checked after the merge. Checks: `pnpm test`, `pnpm build`, offscreen WebKit.

## Rules (`money/invoices.ts`, pure, tested)
- `invoiceStatus(invoice, today)`: `paid` when `paid_on` is set; else `overdue` when `due_on` is before today on the device; else `sent`. On the due day itself it is still `sent`.
- `invoiceGroups(invoices, year, today)`: **unpaid**, all years, by due date (so overdue first); **paid**, dated in `year`, newest first. An old unpaid invoice never disappears because another month is shown.
- `newInvoice`, `formFromInvoice`, `validateInvoice`, `changedFields(form, saved)` (only what differs, for the `PATCH`), using the checks in `money/entries.ts`. Number 1–80 characters, a client picked, due date on or after the date.
- `pdfProblem(file)`: null, or why it can't be sent: over 20 MB, empty, or not named or typed as a PDF. Checked before sending: a server that refuses during the upload often shows up as a dropped connection.
- `csvName(file, book, year)`: `spaternum-business-2026-entries.csv`.

## Invoices view
- Rows: number and client name ("Acme (archived)" via `withLinkedClients`); "Due 5 Jan" / "Overdue · due 5 Dec" (in `--error`) / "Paid 20 Dec", and "no PDF" when there is none; the amount in its currency, with the euro value or "rate pending" under it when it isn't EUR. Headings "Unpaid" and "Paid in 2026" (the year of the month shown).
- **+ Invoice** like "+ Entry". Empty: "No invoices in Business yet."
- Read when the view opens. Offline: "Invoices need the server" with Retry.

## The invoice form
- **Fields:** Number, Client (active ones, plus its own when archived), Amount, Currency, Date (today), Due (30 days after the date until changed by hand), Book.
- **Saving a new one** replaces the address with the invoice's own, where the rest appears. So a failed PDF upload can never lose what was typed. Saving a change sends only the changed fields.
- **PDF:** "Attach PDF" (file picker) or "Open PDF" and "Replace PDF". Open shows the pages inside the app with `PdfPages`, on the PC and the phone. While sending: "Sending…" and the buttons off. After a failure the picked file is kept, with Retry.
- **Paid:** a date (today) and **Mark paid**; once paid, "Paid on 20 Dec 2026" and **Mark unpaid**.
- **Income entry**, once paid: a category of the invoice's book and **Add income entry**; after that, "Income entry added" with a link to it, or "Its income entry is archived" with a link to the Archive page. When there is an entry and the amount, currency, book or client is being changed: "The income entry isn't changed. Open it to correct it."
- **Archive:** "Archive this invoice? Restore it from the Archive page.", plus "Its income entry stays." when it has one.
- PDF, paid, entry and archive are off while the fields have unsaved changes ("Save your changes first"). Each answer replaces the invoice on screen, with no second read.
- Leaving with unsaved changes asks, as the entry form does.

## The year in Totals (`YearSummary.tsx`)
- Shown under Totals when the range is "This year": **Invoices in 2026**: Paid €X (N), Unpaid €Y (N), and "N invoices waiting for a rate are not in the euro amounts" when there are any. A line says "Invoices aren't added to income; their entries are."
- **Export CSV:** three buttons, Summary, Entries, Invoices. Each fetches the file and opens the system's save dialog. Saved → "Saved."; cancelled → nothing.
- Its own error and Retry: when only this part fails, the totals above stay.

## Acceptance criteria
1. `invoiceStatus` the day before, on and after the due date, and paid late. `invoiceGroups` with an unpaid invoice from an earlier year.
2. `validateInvoice` and `changedFields` cases; `pdfProblem` at 20 MB, one byte over, empty, and a `.docx`.
3. Add, change, archive; a taken number shows the server's message, and nothing typed is lost.
4. Marking paid on a screen that is out of date (already paid on another device): the message shows, and the invoice is read again and shown as paid.
5. Tapping Mark paid or Add income entry twice quickly sends one request.
6. The income entry shows in Entries for the paid date's month without a restart (after 11 is merged).
7. PDF: attach, open, replace. Too big or not a PDF is refused before sending. Server stopped halfway: a message and Retry with the same file; the invoice still shows its earlier PDF.
8. An invoice of an archived client opens, shows its name and can be paid.
9. A USD invoice shows "rate pending", later its euro value.
10. Year part: numbers for both books; each CSV saved with the right name; the cancelled dialog; a write error shown.
11. Offline, each of the three screens says it needs the server; Entries, Subscriptions and Categories keep working.
12. Usable at 360 px (offscreen WebKit). `pnpm test` and `pnpm build` pass; the server suite passes on this track's database.

## Error and failure paths
- **Server not reachable while saving:** the form stays as typed with "Invoices need the server — nothing was saved." A repeat after a lost answer may say the number exists: then it was saved, and Retry on the list shows it.
- **`404` on an open invoice** (archived elsewhere): "This invoice isn't here any more. It may be on the Archive page."
- **`4xx` / `5xx`:** the server's message (`moneyError`). A rejected token opens the settings, as everywhere.
- **The PDF can't be drawn** (damaged file): the message `PdfPages` already has; Replace still works.
- **The client list fails:** "Clients couldn't be loaded" with Retry; the invoice's own client is kept.

## Edge cases
Due the same day as the date; paid before the date (paid in advance: allowed); a category made offline that hasn't reached the server yet (the server's `422` is shown); a year with no invoices → zeros; two books with the same client.

## Out of scope
Issuing invoices, reading the PDF's data, sending invoices or reminders by e-mail, saving the PDF to the device, partial payments, invoices on the client's page, PDF export.

## Choices made in this run (UI text for Mihail to confirm)
- **Making the income entry is a step of its own** after marking paid, because the spec says a paid invoice *can* become one. It never happens by itself.
- **Due date 30 days after the date** as the starting value.
- **Unpaid invoices from every year** stay on the list; paid ones follow the year shown.
- **The PDF is attached after the first save.**
- **CSV through the system's save dialog**, with plugins already installed.
- All text quoted above.

## Results (2026-12-25)
Built as listed, in the owned files only. The views were tested in offscreen WebKit against a stand-in server in the contract's shapes, with its error answers, dropped connections and slow answers.
- **Shape of the code:** the rules are in `invoices.ts`. Every change goes through one function in `InvoiceForm.tsx` (`run`): one call at a time, `404` → "isn't here any more", `409` on anything but a save → the message, and the invoice is read again. Something typed while a save is running stays typed (`afterAnswer`); while a new invoice is being created, or a save that leaves is running, the fields are locked, because the screen changes when it's done.
- **Text and behaviour this page didn't settle** (for Mihail to confirm):
  - "Close PDF" while it is open. The PDF opens under its buttons.
  - "Nothing unpaid, and nothing paid in 2026." when the book has invoices, but none for this list.
  - "Open entry" and "Archive" as the links; "The export needs the server"; "Not saved: …" for a failed CSV.
  - Save stays on the invoice; Save from the "Unsaved changes" question leaves, as in the entry form.
  - The list also shows "Clients couldn't be loaded" with Retry; until then a row says "Client linked".
- **Leaving while something is being sent** asks "Still sending…" with Leave anyway and Stay (review, 2026-12-25): it goes on by itself once sent, and stays with the message if that fails. After Leave anyway, a failure is only in the app's error log.
- **The count in "Paid €X (N)" includes invoices waiting for a rate**, only their euros are missing; the note says so.
- **An archived client that can't be fetched** shows as "Client linked" without an error, as in Projects (`withLinkedClients`).
- **"Paid in 2026" goes by the invoice's date**, as `invoiceGroups` says and as the server's totals count: one dated December 2025 and paid in January 2026 is under 2025.
- **Dates in the list have no year**, as quoted above, so an invoice overdue since 2024 reads "due 31 Mar".
- **To check with the real server:** criterion 6 (the entry appears in Entries); the euro value arriving; the messages of `409`, `413`, `422`; a real upload cut halfway; the numbers and the CSV content.
- **To check on a device:** the PDF picker, the save dialog and writing the file, on the PC and Android (stubbed here).

## Related
[[money_spec]] · [[money/10-contract2_spec]] · [[money/11-server2_spec]] · [[money/12-subscriptions_spec]] · [[money/03-reports_spec]] · [[clients_spec]] · [[projects_spec]] · [[archive_spec]] · [[ui-design_spec]]
