# Sub-spec 03 — Agile dashboard: the board in the app

Part of [[agile-dashboard_spec]]. Track on branch `feature/agile-dashboard-client`, started from `feature/agile-dashboard` once [[00-contract_spec]] is merged. Runs beside [[01-server_spec]] and [[02-mcp_spec]].

## What it builds and why
The screens: a project's **Board tab** and the **All boards** view, one set of components for both. It fills the two placeholders the contract made and adds its own files; it edits no shared screen.

Why one track and not two (board tab / All boards): All boards has "the same card actions as on a project's board" (parent: All boards), so it's the same columns, card and card detail with a project filter and the project's name on each card. Splitting would make one track wait for the other's components or copy them.

Design: parent spec sections Columns, Card fields, Durations, Order within a column, Moving cards, Comments, Archiving, All boards; the look follows [[ui-design_spec]].

## What's on screen
**Board** (`screens/board/BoardView.tsx`, used by `BoardTab` and `AllBoardsScreen`):
- Six columns in the fixed order, always shown, empty ones too (a column header with its label and card count). The columns scroll sideways when they don't fit; on the phone each column is about 85% of the screen wide and snaps.
- Above the columns: **+ New card**, and the **feature filter** — filter buttons in a wrapping row (the Archive page's style): All, then each feature by name. On All boards also a **project** filter (All, then each active project) before the features; the feature buttons then show only the picked project's features (with no project picked: none, as features belong to a project).
- **A card** (`CardTile.tsx`): a flat tile like the project grid's (thin line, no shadow — [[ui-design_spec]] has no "cards", the projects grid's tiles are the nearest piece): title (600 weight, cut with "…" after two lines), then a meta line in 13px `--muted`: the durations `3d here · 57d total`, the due date (`Due 2026-12-30`, in `--error` when past), the comment count (lucide `MessageSquare` + number) when there are comments, the feature's name as a tag. On All boards the project's name first in the meta line. **Blocked:** a line `Blocked: <reason>` (or `Blocked`) in `--error` with lucide `Ban`, and a left border in `--error`.
- Cards come in the server's order; the client never reorders them inside a column.
- A click (tap) opens the card detail.

**Card detail** (`CardDetail.tsx`): beside the columns on the PC (the board narrows), the whole main area on the phone, with ✕ to close. The address carries it: `?board=1&card=<id>` on a project, `/projects/boards?card=<id>` on All boards, so Android's Back closes it.
- Title (edit in place), **Move to** (a select with the six columns — also the way to move without dragging), **Blocked** (a checkbox and the reason field), **Due date** (a date input, with ✕ to clear), **Feature** (a select: none, the project's features, "New feature…" which asks a name and an optional spec path inline).
- **Description:** shown as Markdown with react-markdown + remark-gfm, the libraries and the `markdown` class the project reader uses, so it looks the same; **Edit** (pencil) turns it into a plain text box, **✓** saves, **✗** cancels — the reader's buttons.
- The feature's spec, when it has one: a link "Spec: planning/specs/notes_spec.md" that opens the file in the project's reader (`/projects/<id>?file=<path>`). Greyed and not clickable, with "(file not found)", when the path isn't in the project's tree (`GET /api/projects/{id}/tree`, read when the detail opens); greyed with "(not checked)" when the tree can't be read.
- **Comments** (`Comments.tsx`): oldest first, each in Markdown with its date-time and "edited" when `edited_at` is set; ✎ on each to edit (text box, ✓/✗); a box at the bottom to add one, **Add comment**.
- **Archive**: the Archive button, then the inline confirmation "Archive "<title>"? It leaves the board; restore it from the Archive page." with **Archive** (danger) and **Cancel**. After archiving the detail closes.
- On All boards the detail also shows the project's name, linking to the project's board.

**Features** (inside the board's tool area, a **Features** button next to + New card): the project's features listed with name and spec path, each editable (name, spec path) with ✓/✗, and **New feature**. Not on All boards (no single project) unless a project is picked in its filter.

**+ New card:** a title field (focused) and **Add**; it lands in Backlog with the active feature filter's feature, if one is picked. On All boards a project select comes first (preselected when the project filter has one; Add stays off until a project is picked).

## Moving cards (`board/drag.ts` pure rules + the view's pointer handlers)
Pointer events only, no package.
- **PC (mouse):** press on a card and move more than 5 px → dragging; the card follows the pointer as a faded copy; the column under the pointer is marked with the accent border; release over a column → move; release outside or Escape → nothing.
- **Phone (touch):** press and hold 500 ms without moving more than 8 px → the card lifts (and the phone vibrates briefly if `navigator.vibrate` exists); then drag as above. Moving before 500 ms is a normal scroll, so the board still scrolls. While dragging near the left or right edge the board scrolls sideways by itself.
- **The drop:** the card shows in the new column at once (optimistic), then `POST …/move`. If it fails, it goes back to its column and the error line says why. A drop on its own column does nothing.
- The same move is possible from the card detail's **Move to** (keyboard and fallback).
- `drag.ts` holds what can be tested without a screen: the hold timer rule (time and distance), which column a point falls in (from the columns' rectangles), the edge-scroll speed, and the optimistic list change and its undo.

## Live updates and refreshing
- `onLive` + `touchesBoard` ([[00-contract_spec]]): a board event for this project (any project on All boards), or a reconnect → read the cards again (and the open card's detail).
- Several events within 300 ms → one read.
- **While a card is being dragged** the read waits until the drop.
- **While text is being edited** (title, description, a comment) the open detail keeps the text box as it is; latest write wins on the server ([[01-server_spec]]), so ✓ saves over it. No "changed on another device" line for cards (unlike files, nothing is lost: each field saves on its own).
- The board is also read again when the app comes back to the front (`visibilitychange`), so the day counts and an archived project's cards catch up; projects send no event when archived.

## Owned files
`src/client/src/screens/BoardTab.tsx` (fills the placeholder), `screens/AllBoardsScreen.tsx` (fills the placeholder), `screens/board/` (new folder: `BoardView.tsx`, `CardTile.tsx`, `CardDetail.tsx`, `Comments.tsx`, `Features.tsx`, `NewCard.tsx` — split as fits), `src/board/display.ts` + `display_test.ts` (pure rules: grouping by column, labels `3d here · 57d total`, overdue against the device's local date, filters, which spec paths exist), `src/board/drag.ts` + `drag_test.ts`, the **Board** section of `App.css` (new, appended at the end: `/* ---- Board (agile-dashboard_spec.md) ---- */`), this sub-spec (Results).

## Forbidden files
`board/board.ts` and `sync/live.ts` (the contract's; a missing or wrong call is reported, or — if it blocks the work — fixed in a separate small commit named "board.ts: …" and listed under Results), `api/schema.ts` (regenerated only by the contract), `ProjectScreen.tsx`, `ProjectTabs.tsx`, `ProjectsScreen.tsx`, `App.tsx`, `ArchiveScreen.tsx`, `archive/archive.ts`, `ProjectReader.tsx`, other sections of `App.css`, everything under `src/server/`, the parent spec.

## Tests, database, ports
- Install first in the new worktree: `pnpm install --frozen-lockfile` (no new packages).
- `pnpm test` (Vitest) and `pnpm build` pass.
- To see it working: a server on port **8730** (8730–8739 free for this track) with `DATABASE_URL` pointing at the database `spaternum_test_agile_client` (create it, then `python -m spaternum.migrate`), `DATA_DIR` in the scratch folder; Vite on **1431** (`pnpm vite --port 1431 --strictPort`). Check in an offscreen WebKit with stubbed Tauri, as the PC app is checked (see the project memory "Check the PC app myself"), at a PC width and at 400 px (phone layout). Before [[01-server_spec]] is merged, durations show `0d` and there are no live events: check those after the merge.
- `display_test.ts`: grouping keeps the server's order; empty columns present; labels (`0d here · 0d total`); overdue = due before today in local time, today isn't overdue; feature filter; project filter; a spec path missing from the tree → greyed.
- `drag_test.ts`: hold under 500 ms or moving over 8 px → no drag; mouse threshold 5 px; the column hit test, including between columns and outside; optimistic move and undo; a drop on the same column → nothing.

## Acceptance criteria (parent's, made testable)
- **1** — opening a project's Board tab shows the six columns in order, empty ones too.
- **2** (client half) — create, edit, move (drag on PC; long-press then drag on the phone; Move to on both) and archive a card. Android gestures **checked by Mihail** on the phone.
- **3** (client half) — blocked on and off; the blocked mark and reason show on the card.
- **4** (client half) — every card shows `Nd here · Nd total` from the server's numbers.
- **5** (client half) — cards in the server's order; a past due date in red.
- **6** (client half) — comments added, edited ("edited" shows), shown in Markdown.
- **9** (client half) — a change on another device or by Claude shows on the open board without a refresh (check after the merges, two windows).
- **12** (client half) — a card gets a feature; the board filters by it; the spec opens in the reader; a missing spec is greyed.
- **13** (client half) — All boards shows every active project's cards with the project's name, filtered by project and feature.

## Error and failure paths
- **Server not reachable** when the board loads → "The board needs the server — it isn't reachable." with **Retry** (the columns aren't drawn, so nothing looks editable). Same line on All boards.
- **A write fails** (offline, 5xx): nothing is silently lost — the drop is undone and the card returns; an edited title, description or comment **keeps its text in the box** with the error line above **✓**, so ✓ retries; a new card's title stays in the field.
- **404 on a card** (archived or its project archived on another device): the detail closes and the board shows "This card is no longer on the board." The board is read again.
- **404 on the project** (archived elsewhere): the Board tab shows "This project was archived." On All boards its cards leave at the next read.
- **409 on a feature name:** "A feature with this name already exists." next to the field; the text stays.
- **422:** the server's message next to the field (e.g. "the title is empty"); the Add/✓ buttons are also off while the title is blank.
- **401:** the app opens Settings (existing behaviour of `call()`).
- **The tree can't be read** (for the spec link): the path shows greyed, not clickable, with "(not checked)" — a path that can't be checked isn't shown as a working link (security pass, 2026-12-23; was: shown as a normal link).
- **Drag interrupted** (pointer cancel, app to the background): the drag ends with no move. A live event doesn't end it: the read waits until the drop (Live updates).

## What must keep working
The project page's Files, file tabs, side by side, chats and the phone's chat row; the Projects grid; the Archive page (another track — select-several — reworks it tonight, so this track doesn't touch it); scrolling the board and the page on the phone (the long-press must not block normal scrolling).

## Edge cases
- A project with no cards → six empty columns and "No cards yet." under + New card.
- Fifty cards in one column → the column scrolls on its own (PC) / the page scrolls (phone).
- A very long title → two lines and "…" on the tile; whole in the detail.
- A due date today → not red. Time zones: dates are calendar dates, compared with the device's local date.
- A card moved by Claude while its detail is open → the detail updates (unless a field is being edited).
- A feature filter on a feature that gets renamed → still filtered (by id).
- Dropping a card at the same moment another device archives it → the move answers 404 → it leaves the board with the 404 line.
- The phone rotated mid-drag → the drag ends with no move.

## Out of scope
Selecting several cards (select-several can add it later); keyboard drag; manual order; the import of existing `tasks.md` files; per-column stats; anything on the server.

## Choices made overnight
- **Card detail inside the board** (beside the columns on the PC, full screen on the phone), not in the tool panel: the project page's tool panel belongs to `ProjectScreen` (status, files), and the same component then works on All boards.
- **A "Move to" select** in the detail besides drag and drop: a fallback when a drag is awkward (narrow phone, long column) and a way to test moves without gestures.
- **Long-press 500 ms, 8 px slack; mouse drag after 5 px**; a short vibration on lift where the phone allows it.
- **Blocked in `--error`** (red for "danger" per [[ui-design_spec]]) with a red left border; overdue dates in `--error` as the parent says. No new colour token.
- **Features managed on the board** (Features button): the parent says each project has its own list with a name and a spec file, but not where it's edited.
- **New card lands in Backlog** with the filtered feature; other fields are set in the detail.
- **No "changed on another device" line** for cards: each field saves on its own and latest write wins.
- **Day counts refresh** on events, on reconnect and when the app comes back to the front — not on a timer.
- **UI text** for Mihail to confirm: column labels (Backlog, Analysis, Ready, In Progress, Review, Done), "+ New card", "Add", "Features" (with a Tags icon), "New feature", "New feature…", "All" (filters), "3d here · 57d total", "Due 2026-12-30", "Blocked: <reason>", "Move to", "Blocked", "Reason", "Due date", "Feature", "None", "Spec: <path>", "(file not found)", "(not checked)", "Loading…", "Description", "Add comment", "edited", "Archive", "Archive "<title>"? It leaves the board; restore it from the Archive page.", "Cancel", "No cards yet.", "The board needs the server — it isn't reachable.", "Retry", "This card is no longer on the board.", "This project was archived.", "A feature with this name already exists.", "Project" (All boards select), "Board" and "All boards" (from the contract).

## Results
**2026-12-23, client track built** (against the contract's server: durations `0d`, no live events yet).
- **Files:** `screens/board/BoardView.tsx` (columns, filters, reads, moves, the open card in the address), `CardTile.tsx`, `CardDetail.tsx`, `Comments.tsx`, `Features.tsx` (also `FeatureForm`, `SpecLink`, `useProjectFiles`), `NewCard.tsx`, `Md.tsx` (the reader's Markdown setup, one place), `useCardDrag.ts` (the pointer handlers around `board/drag.ts`); `board/display.ts`, `board/drag.ts` with 20 + 11 Vitest tests; the Board section of `App.css`. `BoardTab.tsx` and `AllBoardsScreen.tsx` render `BoardView`.
- **Checked in an offscreen WebKit** (PC 1400 px; 400 px with an Android user agent), no errors: six columns with counts, empty ones too; tile meta line, past due in red, today not; blocked line and red edge; card detail with Move to, blocked + reason, due date, feature (409 line on a taken name), description, comment add and edit ("edited"), archive with the inline question; feature filter; spec link opens the reader, greyed "(file not found)" for a missing path; Features panel rename; All boards with project names, the project filter showing that project's features, new card with the project preselected and the filtered feature; mouse drag (after 5 px) and Escape; on the phone a quick swipe doesn't drag, a 500 ms hold lifts, edge scroll, drop; the phone's card detail fills the main area and Back closes it. Error paths: server down → the board line with Retry; a failed move snaps back with "<title> went back to <column>: <why>" (also under Move to); a failed title save keeps the typed text; a card archived elsewhere → detail closes, "This card is no longer on the board."; project archived while open → "This project was archived.".
- **Markdown safety:** same setup as the reader (no `rehype-raw`): raw HTML shows as text, a `javascript:` link gets an empty `href` (checked).
- **Not checked yet:** live updates from another device (needs [[01-server_spec]]), real durations, Android gestures on the device (Mihail).
- **Contradiction in this spec** (fixed 2026-12-23): Live updates says a read *waits* until the drop; Error paths listed "a live event" as interrupting a drag. Built: the read waits (the drag isn't thrown away); Error paths now says so.
- **Review and security pass (2026-12-23):** unticking Blocked while a reason is being typed sends only `blocked: false` (`display.blockedChange`; it sent the draft too and got `422`, so the card couldn't be unblocked); All boards: a project's features that fail to load (other than a `404`, a project archived meanwhile) fail the read and show the error line, instead of being left out silently; "This project was archived." goes away when a later read succeeds (project restored); `NewCard.tsx` uses `display.newCardFeature`; a spec path that can't be checked shows "(not checked)" (above).
- **No `board.ts` change needed.** The generated `NewCard` type asks for every defaulted field, so `NewCard.tsx` sends them with the server's defaults.
- **Choices beyond the spec:** card detail pushes to history on the phone and replaces on the PC (as the Board tab); filters live in the screen's state, not the address; a reread that fails after the board is shown keeps the board with the error line (so drafts in the detail aren't lost); the new card form stays open after Add for the next one, with Cancel; projects in the All boards filter sorted by name; feature edits use Save/Cancel buttons (words) rather than ✓/✗. Extra UI text: "No comments yet.", "No description.", "No features yet.", "Comments", "Name", "Spec path (optional), e.g. planning/specs/notes_spec.md", "Title", "Save", "Close", ""<title>" went back to <column>: <why>".

## Related
[[agile-dashboard_spec]] · [[00-contract_spec]] · [[01-server_spec]] · [[02-mcp_spec]] · [[ui-design_spec]] · [[projects_spec]] · [[client-foundation_spec]] · [[select-several_spec]]
