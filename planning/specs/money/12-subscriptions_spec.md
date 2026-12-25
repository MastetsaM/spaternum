# Sub-spec 12 — Client: subscriptions and the calendar's layer

Part of [[money_spec]] (section "What it tracks" → Subscriptions; "Decided 2026-12-22" → Subscriptions) and [[calendar_spec]] ("Layers from other workspaces"). Fills the Subscriptions view and form that [[money/10-contract2_spec]] wires in, and adds switchable layers to the calendar, with renewals as the first one. Everything is a local read or write in RxDB, so it works offline.

**Branch:** `feature/money-2-subscriptions`, from `feature/money-2` after the contract is merged. Runs at the same time as 11 and 13; shares only `App.css`, each in its own sections.

## Owned files
- `src/client/src/money/subscriptions.ts`, `subscriptions_test.ts` (new): pure rules.
- `src/client/src/screens/money/SubscriptionsView.tsx`, `SubscriptionForm.tsx` (replace the stub bodies; keep the props).
- `src/client/src/calendar/layers.ts`, `layers_test.ts` (new); `calendar/display.ts` and `display_test.ts` (only the saved view settings).
- `src/client/src/screens/CalendarScreen.tsx`: only `CalendarView` and `DayList`.
- `src/client/src/App.css`: only "Money: subscriptions" and "Calendar: layers".
- This sub-spec's Results.

## Forbidden files
`money/{types,view,store,api,entries}.ts`, `screens/money/form.tsx`, `EntryForm.tsx`, `MoneyScreen.tsx` (import only; if one must change, stop and report), every invoice file and `YearSummary.tsx` (13), `calendar/{calendar,store}.ts`, the event form in `CalendarScreen.tsx`, `sync/**`, `api/**`, `archive/**`, `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages (`temporal-polyfill` is installed).

## Test setup
`TEST_DATABASE=spaternum_test_money2_subscriptions`; API on 8832 with its own `DATA_DIR`, Vite on 1472; scratch subfolder `money2-subscriptions/`. Checks: `pnpm test`, `pnpm build`, offscreen WebKit. The subscriptions sync is real from the contract on, so nothing here waits for 11.

## Rules (`money/subscriptions.ts`, pure, tested)
- `renewalsBetween(sub, from, to)`: every renewal day from `from` to `to` (both included), as `"YYYY-MM-DD"`. The n-th renewal is `renews_on` + n × `period_months`, **always counted from `renews_on`**; a day the month doesn't have becomes its last day (Temporal's `overflow: "constrain"`). So the 31st gives 28 February and then 31 March again. Nothing before `renews_on`. The first n comes from the month difference, not from a loop starting at `renews_on`, so an old date costs nothing.
- `nextRenewal(sub, today)`: the first one on or after today (today counts).
- `periodLabel(months)`: "every month", "every 3 months", "every year" (12), "every 2 years" (24).
- `subscriptionRows(subs, book, today)`: the book's, by next renewal, then name.
- `newSubscription`, `formFromSubscription`, `validateSubscription`, `toSubscription`: like the entry's in `money/entries.ts`, using its `parseAmount`, `isCurrency`, `isDay` and `storableText`. The name is 1–80 characters after trimming.
- `renewalItems(subs, from, to): LayerItem[]`: both books, for the calendar.

## Subscriptions view and form
- One row each: name; "every month · next 31 Jan 2027"; the amount in its own currency on the right. **+ Subscription** like "+ Entry" (bar on the PC, round button on the phone). Tapping a row opens it. The month switch has no effect here, as on Categories. Empty: "No subscriptions in Business yet."
- Form fields: **Name**, **Amount**, **Currency** (EUR first), **Repeats** (Every month · Every 3 months · Every 6 months · Every year · Every 2 years; another stored value is shown and kept), **Renews on** (today by default; hint "Any renewal date. The next ones are counted from it."), **Book**. Save, Cancel, Archive ("Archive this subscription? Its renewals leave the calendar. Restore it from the Archive page."), and the question when leaving with unsaved changes, as in the entry form.

## Calendar layers
- `calendar/layers.ts`: `LAYERS = [{ id: "subscriptions", label: "Subscriptions" }]` and `LayerItem = { key, layer, day, title, meta, href }`. A later layer (social media posts, [[social-media_spec]]) adds one line and one function that returns `LayerItem`s. The calendar knows nothing about money beyond calling `renewalItems`.
- **On screen:** all-day blocks in week, day and month, in a look of their own (outline, no fill), e.g. "Adobe CC · €12.50". They can't be dragged, resized or edited. A click opens the subscription in Money; Back returns to the calendar on the same dates.
- **Year view:** no dots, those stay for Busy days. **Month view:** shown, although month shows only Busy events: that rule is about events, and a layer is switched on on purpose.
- **Day list** (tool panel): the day's renewals after its events, marked "Renewal · Business".
- **The switch:** a "Layers" part under the day list with one checkbox per layer; on the phone it's in the same tool panel. Saved per device with the view (`spaternum.calendar`). On at first; a saved value from before (only the view) counts as on.
- Layer items are kept apart from events: they never reach `occurrences`, `occurrenceInSlot`, the drag code or `calendar_events`.

## Acceptance criteria
1. `renewalsBetween`:
   - 31 Jan 2027 monthly → 28 Feb, 31 Mar, 30 Apr; in 2028 → 29 Feb.
   - 29 Feb 2028 yearly → 28 Feb 2029, 29 Feb 2032.
   - 30 Nov every 3 months → 28 Feb, 30 May; 31 Aug every 6 months → 28 Feb, 31 Aug.
   - A range that starts or ends on a renewal includes it; a range before `renews_on` is empty; `renews_on` in year 1 answers at once.
2. `nextRenewal` on the day itself, the day after, and with `renews_on` in the future.
3. The form refuses an empty name, an 81-character name, a NUL, amount `0`, currency `EURO` and an empty date; nothing invalid is ever written.
4. A subscription added on the PC shows in the list and the calendar at once and reaches the server (`/pull`).
5. Server stopped: add, change and archive work, and the calendar shows the renewals; once it's back, everything arrives.
6. The layer switch hides and shows renewals in month, week, day and the day list, survives a restart, and doesn't reset the saved view.
7. Clicking a renewal opens the subscription; Back returns to the same dates. With unsaved changes in an open repeating event, the existing question comes first.
8. A renewal can't be dragged; a tap on a time slot of that day still makes an event; the year view's dots don't change.
9. Every calendar test passes; the only ones changed are about the saved settings.
10. Usable at 360 px (offscreen WebKit, screenshots in scratch). `pnpm test` and `pnpm build` pass.

## Error and failure paths
- **The local write fails:** the form stays open with "Couldn't save on this device: …".
- **Archived on another device while open:** as the entry form: the fields stay visible, saving is off, and it says why.
- **The local subscriptions can't be read:** the calendar shows its events without the layer, and the error is logged.
- **Saved settings are broken or storage is refused:** default view, layers on.

## Edge cases
- **A currency other than EUR:** shown in its own currency everywhere; nothing is converted, since a future renewal has no rate.
- **A price change:** the new amount shows on past renewals too. Past renewals are dates, not records; what was really paid is in Entries.
- **A renewal day** is a plain date: the same day in every time zone and across the clock change.
- Two renewals on one day: two items.

## Out of scope
Reminders, creating the expense entry on renewal, a monthly total of subscriptions, weekly periods, an end date, the social media layer.

## Choices made in this run (UI text for Mihail to confirm)
- **The 31st falls on the last day of shorter months**, which is how subscriptions are usually billed. The calendar's own "every month" events skip those months instead (the `RRULE` standard); the two rules differ on purpose.
- **Cancelled = archived.** No end date and no "cancelled" state.
- **Nothing is written to Entries on a renewal.** The spec only asks to see what's coming.
- **Both books in one layer**, each item marked in the day list.
- **On by default**, shown in month, no dots in year.
- All text quoted above, plus "+ Subscription", "Repeats", "Renews on", "Layers".

## Results (2026-12-25)
Built as listed: the rules, the list and form, the calendar's layer with its switch. `pnpm test` (603 tests) and `pnpm build` pass; the only existing tests changed are the two about the saved settings.
- **Checked in offscreen WebKit** against a local server, at 1200–1300 px and 360 px: criteria 3–8 and 10, offline add, change and archive across an app restart, and every failure path except refused storage. The dragging check used synthetic mouse events: an ordinary event moved, a renewal didn't.
- **Saved settings:** `{view, layers: {subscriptions: true}}`; only a stored `false` switches a layer off, so a later layer starts on.
- **A row the server would refuse** (a period of 0, a date that isn't real; only possible by editing Postgres) is left out of the list and the calendar instead of breaking them (security test, 2026-12-25).
- **Not checked:** a real finger on the phone (long-press on a renewal).
- **Found, fixed at the merge** (the question scrolls into view): at 360 × 740 the "Unsaved changes" question (`LeaveQuestion` in `screens/money/form.tsx`) appears under the form, below the visible part, so ← seems to do nothing until you scroll. It's shared by Money's forms; scrolling it into view there would fix them all.

## Related
[[money_spec]] · [[money/10-contract2_spec]] · [[money/11-server2_spec]] · [[money/13-invoices_spec]] · [[money/02-entries_spec]] · [[calendar_spec]] · [[social-media_spec]] · [[ui-design_spec]] · [[2026-10-21-sync-rxdb]] · [[2026-10-20-offline-latest-write-wins]]
