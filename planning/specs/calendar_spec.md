# Spec — Calendar (draft)

Status: **done, 2026-10-30** (agreed 2026-10-29). All open questions answered (see "Decided 2026-10-29").

## What and why
A personal calendar for daily use on PC and Android, in the style of Teams: **year, month and week views**, with the day split into **30-minute slots**. It works **offline**, like notes: Mihail shouldn't have to think about the connection (decided 2026-10-29). Repeating events are in from the start.

It moves ahead of [[notes-recordings_spec]] because it's more urgent (Mihail, 2026-10-29).

The calendar UI comes from a library, not from scratch: **FullCalendar v7** for the views and **rrule-temporal** for repeating events. The reasons and alternatives are in [[2026-10-29-calendar-fullcalendar]].

## Decided 2026-10-29
- **Offline:** yes. Events live in RxDB on each device and sync like notes ([[2026-10-21-sync-rxdb]], [[2026-10-20-offline-latest-write-wins]]).
- **Repeating events:** yes, stored as standard repeat rules (RFC 5545 `RRULE`) and expanded with `rrule-temporal`.
- **Reminders / phone notifications:** later, not in this spec.
- **Sync with Google / Outlook / Teams:** no. It's Spaternum's own calendar.
- **Order:** the calendar comes before notes with recordings.
- **Year view:** days with events get a dot; a tap opens that day.
- **Day view:** yes, next to year, month and week.
- **Week start:** Monday.
- **Edit "All" with changed occurrences:** if the time or the rule changes, the exceptions are archived.
- **Colours / categories:** later.
- **New event from a tap:** 30 minutes long.
- **Hours in week/day:** the full 24 h, scrolled to 08:00 when opened.

## Decided 2026-10-30 (after trying it on the devices)
- **Show as:** each event is *Busy*, *Tentative* or *Free*, like Teams. New events are Busy. Tentative = not confirmed yet; Free = doesn't take the time.
- **Picking the time:** a date field plus a list of times every 30 minutes (00:00 … 23:30), on PC and phone. The PC app's browser engine (WebKitGTK on Linux) only offers a date picker for a combined date-time field.
- **Where the form goes:** PC: in the tool panel on the right, next to the calendar. Phone: its own screen, as before.
- **Save button for repeating events:** the scope question used to pop up at the first keystroke, while still typing. Now a repeating event has *Save* and *Discard*; *Save* asks which events. Leaving with unsaved changes asks *Save* / *Discard* / *Keep editing*. One-off events still save on their own.
- **Phone header:** *Today* sits next to the arrows, and the title is short: DD MMM YY (e.g. 27 Oct 26). ‹ › Today are one joined group and the title is 17px, so the week title fits on one line ([[ui-design_spec]]).
- **The PC follows the phone** (Mihail, 2026-10-30): the same joined ‹ › Today group and the same short title. Where the two differ for no reason of space, the PC is brought in line with the phone.
- **Month and year show only Busy events** (and the year's dots only Busy days). Tentative and free events are seen in week and day; once one is set to Busy it shows in month and year too.
- **The tool panel lists one day's events** (Mihail, 2026-10-30; it used to repeat Today and the view buttons, which are already in the calendar's toolbar). All statuses, each marked; a click on one opens it in the form. The day is today at first, then the day clicked (any view) or the day shown in day view. PC month view: a click no longer creates an event, a drag does (even within one day). Phone, year view: a tap still opens the day view.

## Decided 2026-11-13
- **New-event button:** a **+** in the top row, joined to the ‹ › Today group, on the phone and the PC. It makes a 30-minute event and opens the form. On the day listed in the panel (today at first): if that's today, it starts at the next half hour (:00 or :30) from now; on any other day, at 08:00. Taps on empty slots still create events too.
- **A tap in an occupied slot opens the event** (week and day views): a tap (PC click, phone long-press) on a single slot that an event already covers, including the empty strip beside its block, opens that event instead of making an overlapping one. If several cover it, the one that starts first. A tap on a block still opens that block's event. To make an overlapping event on purpose: the + button or a drag across slots. All-day row and month view are unchanged.
- **Phone: a shorter hold.** Creating on a slot or moving an event needs a 0.3 s hold before the drag (FullCalendar's default was 1 s). The hold stays so a swipe still scrolls.

## Layers from other workspaces (planned 2026-12-22, designed 2026-12-25)
Money's subscription renewals and, later, social media posts show in the calendar as **layers** that can be switched on and off; they stay managed in their own workspaces ([[social-media_spec]], [[money_spec]]). A layer's items are read-only all-day blocks, kept apart from events: they're never stored in `calendar_events`. The design, with renewals as the first layer, is in [[money/12-subscriptions_spec]].

## Data model
Owned by the new `calendar` module. Plain SQL ([[2026-10-21-database-access-plain-sql]]). One synced table.

```sql
CREATE TABLE calendar_events (
    id             uuid PRIMARY KEY,               -- generated by the client
    title          text NOT NULL,
    notes          text NOT NULL DEFAULT '',       -- free text under the event
    all_day        boolean NOT NULL DEFAULT false,
    start_at       timestamptz NOT NULL,
    end_at         timestamptz NOT NULL,           -- after start_at
    time_zone      text NOT NULL,                  -- IANA name, e.g. 'Europe/Lisbon'
    rrule          text,                           -- NULL = one-off; e.g. 'FREQ=WEEKLY;BYDAY=MO'
    series_id      uuid,                           -- set on an exception: the repeating event it changes
    original_start timestamptz,                    -- set on an exception: which occurrence it replaces
    cancelled      boolean NOT NULL DEFAULT false, -- exception that removes one occurrence
    show_as        text NOT NULL DEFAULT 'busy',   -- 'busy' | 'tentative' | 'free' (added 2026-10-30)
    created_at     timestamptz NOT NULL,
    updated_at     timestamptz NOT NULL,           -- latest write wins
    archived_at    timestamptz,                    -- NULL = active
    seq            bigint NOT NULL                 -- server-assigned on every write; sync pulls by this
);
```

Three kinds of row, all in the same table:
- **One-off event:** `rrule`, `series_id` and `original_start` are NULL.
- **Repeating event (series):** `rrule` is set. `start_at`/`end_at` are the first occurrence; their length is every occurrence's length.
- **Exception:** `series_id` + `original_start` point at one occurrence of a series. It either replaces that occurrence (new time, title…) or, with `cancelled = true`, removes it.

Choices:
- **Exceptions are their own rows**, not a list inside the series row. If one device moves Monday's meeting and another moves Tuesday's while offline, both changes survive. With a list in one row, latest write wins would drop one of them.
- **`time_zone` is stored** so that "every Monday at 10:00" stays at 10:00 after the clocks change (Portugal has summer time). Occurrences are expanded in that zone, not in UTC.
- **No foreign keys** (same reason as notes, [[notes_spec]]): an exception can reach the server before its series.
- **Archive, never delete**, like every module. The server keeps archived rows.
- **`show_as` is per row**, like the title: an exception can be Tentative while the rest of its series is Busy. A row from an app that doesn't send it yet is stored as Busy.
- **The `RRULE` text is the standard format**, so a later export to `.ics` or a switch of library doesn't change the data.

## Views
Using FullCalendar's free views:
- **Year:** 12 small months (`multiMonthYear`). Days with events get a dot. A tap on a day opens the day view.
- **Month:** classic month grid (`dayGridMonth`).
- **Week:** 7 columns with time rows (`timeGridWeek`), all-day events in a strip at the top.
- **Day:** one column with time rows (`timeGridDay`).
- **Slots:** always 30 minutes, no switch (Mihail, 2026-10-30, after trying it on the phone; the 15/30 switch was dropped). The last view used is saved per device, like favorites ([[favorites_spec]]).
- A **Today** button and back/forward arrows. Weeks start on **Monday**.
- Week and day show the **full 24 h**, scrolled to **08:00** when opened.
- The app opens the calendar on the view used last on that device.

## Creating and editing
- **Both:** the **+** button in the top row creates a 30-minute event (see "Decided 2026-11-13"). A tap on a slot an event already covers opens that event.
- **PC:** click an empty slot to create a **30-minute** event, or drag across slots to choose its length; drag an event to move it; drag its bottom edge to change its length.
- **Phone:** long-press (0.3 s) on a slot to create a 30-minute event; long-press an event, then drag, to move it (FullCalendar's touch behaviour). A tap opens the event.
- The **event form** has: title, all-day, start, end, show as, repeat, notes. A one-off event saves on its own, like notes; a repeating event has *Save* and *Discard*. On the PC it opens in the tool panel on the right, with the calendar still in view; on the phone it's its own screen.
- **Start and end** are a date field plus a list of times every 30 minutes. An event at another minute (e.g. 10:15, synced from elsewhere) keeps that time as an extra entry in the list.
- **Show as** on screen (week and day; month and year show only Busy): *Busy* = the normal block; *Tentative* = striped and in italics (italics only where an event has no block, like timed events in the month view); *Free* = faded. The same in every view except the year view (dots only).
- **Repeat** options in the form: none, every day, every week (choose days), every month (same date), every year, plus "every N" and an end (never / on a date / after N times). The rule is written as `RRULE` text, so other patterns can be added later without changing data.
- **Saving changes to an occurrence of a repeating event** asks: *Only this one* / *This and following* / *All*. Leaving the form with unsaved changes asks *Save* / *Discard* / *Keep editing* first.
  - *Only this one* → writes an exception row.
  - *This and following* → ends the old series just before this occurrence (`UNTIL` = 1 second before; a `COUNT` is split between the two) and creates a new series from this occurrence. Ending it "the day before" would drop other occurrences on the same day.
  - *All* → edits the series row. If the time or the rule changes, the series' exceptions are archived, because they may no longer match an occurrence.
- **Archiving** works the same way: only this one (cancelled exception), this and following (`UNTIL`), or all (the series and its exceptions are archived together and restored together, like a folder in [[notes_spec]]).
- **Archived = locked** (Mihail, 2026-10-29): an archived event, series or exception can't be changed. To change it, restore it from the Archive page first. The server refuses a change to an archived row and sends the archived row back, so the device drops it. This differs from notes, where a later edit brings a note back.
- **On the Archive page** each archived one-off event or series is one entry (a series shows how many changed occurrences were archived with it). Exceptions never show on their own: they come back only with their series.
- **End before start** is refused in the form; the server stores what it gets, like empty notes ([[notes_spec]]).

## Offline and sync
- Same as notes: RxDB collection `calendar_events`, pull/push through the sync helper, SSE for live updates, `serverNow()` for `updated_at`.
- Occurrences of repeating events are **computed on the device**, only for the dates on screen. They're never stored.
- **The year view** is the widest range, at one year. Expanding a year of daily events is ~365 items per series, which is fine.

## Inputs and outputs
- **Input:** create, edit, move, resize, repeat, archive events; switch view; jump to a date.
- **Output:** year / month / week / day views; event form; archived events on the shared Archive page ([[archive_spec]]).
- **Server:** `calendar` module with pull/push, `list_archived()` and `restore(id)`.

## Acceptance criteria (done when…)
1. Year, month, week and day views work on PC and Android; week and day are split into 30-minute slots.
2. Events can be created, edited, moved, resized and archived, with the mouse on the PC and by touch on the phone.
3. All-day events show in the all-day strip and in the month/year views.
4. Repeating events (daily, weekly on chosen days, monthly, yearly, every N, with an end) show on the right dates.
5. A weekly 10:00 event stays at 10:00 across the summer-time change in March and October.
6. Changing or archiving *only this one*, *this and following* and *all* each do what they say.
7. With no connection, events can be created and edited on both devices; once back online, the changes reach the server and the other device.
8. The same event edited on two devices: the later edit wins, nothing crashes.
9. Archived events appear on the Archive page; restoring a series brings back its exceptions with it.
10. Tests pass: server (sync, archive, restore) and client (Vitest: occurrence expansion, the three edit modes, the DST case).
11. Each event can be set to Busy, Tentative or Free; each looks different in week and day views, month and year show only Busy; the setting syncs.
12. On the PC the form opens in the right panel and the start and end time can be picked; on the phone it's its own screen.

## Edge cases and failure modes
- **End before start** → refused in the form.
- **Event across midnight** → shown on both days.
- **An exception arrives before its series** → nothing shows for it until the series arrives. A cancelled exception on its own shows nothing anyway.
- **An exception whose occurrence no longer exists** (the series changed on another device) → not shown; it stays in the database.
- **A rule the device can't read** (corrupt text) → the event shows once at its start, with a mark, and doesn't crash the view.
- **Edited offline on one device, archived on the other** → if the archive reached the server first, the edit is refused and the event leaves the editing device; it stays in the Archive unchanged, and the offline edit is lost.
- **Endless repeats** → fine, since only the dates on screen are expanded.
- **"Every month on the 31st"** → months without a 31st are skipped (standard `RRULE` behaviour).

## Out of scope
- Reminders and phone notifications (later, own spec).
- Sync or import/export with Google, Outlook, Teams or `.ics` files.
- Invites and other people (single user, [[PRD]]).
- Colours, several calendars or categories (later).
- Showing events in a time zone other than the device's.
- Search over events.
- Links to notes, projects or clients (later, through IDs as in [[2026-10-20-architecture-modular-monolith]]).
- FullCalendar's paid views (timeline, resources).

## Client details (2026-10-29)
Decided while building, from the defaults the screens needed. Change any of them after the device check.
- **First open:** week view. After that, the last view used on that device.
- **Times** in 24-hour format.
- **All-day off** → the event goes to 09:00–09:30 on its first day. **All-day end** is shown as an inclusive "Last day".
- **Changing the start** moves the end with it, so the length stays.
- **"After N times"** starts at 10.
- **"Only this one"** is greyed out when the repeat was changed (one occurrence can't take a new rule).
- **A one-off made to repeat** saves on its own once more (that save makes it a series); after that the form has Save and Discard.
- **A rule the app can't read** shows with ⚠ and a dashed red outline, and can't be dragged.
- **Year view** shows dots only (Busy days); creating events there is off; on the phone a tap on a day opens the day view, on the PC it lists the day in the panel.
- **Phone:** the view buttons sit in a bar at the bottom of the calendar. **Phone and PC:** the top row starts with ‹ › Today, and the title is short: day "27 Oct 26", week "26 Oct – 01 Nov 26" (one month: "19 – 25 Oct 26"), month "Oct 26", year "2026".
- **The form** has its own address (`/tools/calendar/<occurrence>`). On the phone it's its own screen, so Android's back gesture returns to the calendar, on the same dates. On the PC the address opens it in the tool panel (the panel opens if it was closed); a ✕ closes it and brings back the day list.
- **PC, while an event is open in the panel:** that event (and every occurrence of its series) can't be dragged on the calendar; its times change in the form. This keeps the form and a drag from overwriting each other. Other events drag as usual.

Known limits:
- The open form doesn't follow edits made on another device meanwhile. It only notices when the event is archived elsewhere.
- A repeating event's unsaved changes stay only in the open form: if Android closes the app while it's in the background, they're lost.
- PC: creating an event on the calendar while another has unsaved changes, then choosing *Keep editing*, leaves the new empty event in the calendar.
- Devices with a saved favorites list don't show Calendar there until it's starred.

## Results — server (2026-10-29)
Built in `src/server/spaternum/calendar/`; 15 tests in `tests/calendar_test.py` pass. The tests were written from this spec by a separate agent that didn't see the code. Covers the server part of criteria 7–10: sync of one-offs, series and exceptions; latest write wins; an exception arriving before its series; archiving a series archives its exceptions (earlier-archived ones keep their time); Archive page entries and restore.
- Archived rows are locked (added the same day): a change pushed to an archived row is refused; 2 tests cover it (55 server tests in total).
- An exception archived while its series stays active can't be restored on its own; that only happens through *All*, which archives them on purpose.

## Results — client and devices (2026-10-30)
Mihail checked every acceptance criterion (1–12) on the phone (APK, over Tailscale) and the PC against the PC's dev server: all pass. 157 client tests (Vitest) and 57 server tests pass. The device check brought three rounds of changes, all in the sections above: 30-minute slots only; show as busy / tentative / free; date + time list; the PC form in the right panel; Save / Discard for repeating events; the short phone title; Busy-only month and year; the PC day list.
- Fixed on the way: the weekday buttons didn't show after picking "Every week" on an existing series (the scope question, answered *Only this one*, put the repeat back and locked it).
- Compared with the spec before merging: the code matches the scope, the criteria and the out-of-scope list. *Show as* isn't the "colours / categories" left out of scope: it's three fixed states, not user-made categories.
- Still open: the client bundle is about 1 MB (Vite's chunk-size warning); fine for a local app, not split for now.

## Related
[[PRD]] · [[TECH]] · [[tasks]] · [[2026-10-29-calendar-fullcalendar]] · [[2026-10-21-sync-rxdb]] · [[2026-10-20-offline-latest-write-wins]] · [[2026-10-21-database-access-plain-sql]] · [[2026-10-20-architecture-modular-monolith]] · [[notes_spec]] · [[archive_spec]] · [[favorites_spec]] · [[notes-recordings_spec]] · [[social-media_spec]] · [[money_spec]] · [[money/12-subscriptions_spec]]
