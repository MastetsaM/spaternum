# Spec — Select several items

## What and why
Pick several items and act on them in one go, instead of one at a time. In the Notes list: archive, or move to a folder. On the Archive page: restore. Asked for by Mihail on 2026-11-26. Decided on 2026-12-22, following the recommendations.

It's built as **one shared selection piece** (selection state, the bar, and the PC and phone gestures). Notes and the Archive page use it first. Other lists (Projects, Clients, board cards) can use it later without new design work.

## How selecting works
- **PC:**
  - A checkbox shows on an item when the pointer is over it. Clicking it starts selecting.
  - **Ctrl-click** adds or removes one item.
  - **Shift-click** selects everything between the last clicked item and this one, in the order on screen.
- **Phone:**
  - **Long-press** an item to start selecting. The Notes list and the Archive list use long-press for nothing else.
  - While selecting, a tap adds or removes an item instead of opening it.
- **While selecting:** a bar replaces the top of the list with "**N selected**", the actions, and **✕** to stop. The Back button (phone) and Esc (PC) also stop selecting.
- **When selecting ends:** after an action finishes, when you leave the page, or when the selection becomes empty.

## Notes list
- **Selectable:** the notes and folders in the list on screen. That's the current folder, the Pinned section, or search results. Selecting doesn't cross into other folders.
  - *Screen order* (for Shift-click) is the order of the rows: Pinned, then the sub-folders, then the notes. Search results hold only notes.
  - The Pinned section lists pinned notes from every folder ([[notes-recordings_spec]]), so a selected pinned note can sit inside a selected folder. That's the "note inside a selected folder" case below.
- **Archive:** archives every selected item. A folder takes everything inside it along, as archiving one folder already does ([[notes_spec]]). A note selected inside a selected folder is archived with the folder, nothing extra happens. Works offline, like archiving one item: it syncs later.
- **Move to folder:** uses the same folder list that moving a single note already uses: a drop-down (`<select>`) with Top level first, then every folder indented by depth. For several items it sits in the selection bar. Every selected note and folder moves into the folder picked, keeping its own contents. A folder can't move into itself or one of its own sub-folders. Those folders are greyed in the picker, and if a picked folder would cause that for any selected folder, the move is refused and the reason shown. Works offline.
- **Confirm:** "Archive N items?" only when more than one item is selected. Moving needs no confirm.

## Archive page
- **Selecting:** the same gestures, plus **Select all**, which selects every row the current filter shows (e.g. all Recordings).
- **Restore:** restores each selected item through the existing `POST /api/archive/{module}/{id}/restore`, one after another. No new server route.
  - Restoring one item can bring back another that is also selected: a recording restored on its own brings back its archived note ([[notes-recordings_spec]]). Items archived together with a folder or series aren't rows of their own, and items archived separately before stay archived when their folder comes back, so a folder never does this. An item can also have been restored on another device meanwhile. In both cases its own restore answers `404` ("already restored"), which counts as done, the same as today's single restore.
  - Items that fail for another reason stay selected and the page says how many failed and why. The rest leave the list.
- **Confirm:** none, as today. Nothing is lost, since items can be archived again.
- **Online only**, like the page.

## Inputs and outputs
- **Input:** selection gestures; Archive and Move to folder (Notes); Select all and Restore (Archive page).
- **Output:** the same changes the single actions make: notes and folders archived or moved through sync; items restored through the archive API.
- **No server change.**

## Acceptance criteria (done when…)
1. On the PC, the hover checkbox, Ctrl-click and Shift-click select items in the Notes list and on the Archive page. On the phone, long-press starts selecting and taps add or remove.
2. The bar shows the count and the actions. ✕, Esc and the phone's Back stop selecting.
3. Archiving several notes and folders archives them all, folders with their contents, and asks to confirm when there's more than one. It works offline and syncs later.
4. Moving several notes and folders puts them all in the picked folder. A move that would put a folder inside itself is refused with the reason.
5. Select all on the Archive page selects what the filter shows. Restore brings everything back. An item already brought back by its folder doesn't count as an error. Real failures stay selected, with the reason.
6. Vitest for the selection rules: ranges in screen order, adding and removing, what counts as a loop, and the restore results.

## Edge cases and failure modes
- A selected item is archived or moved on another device while selecting → it drops out of the selection when the list updates.
- The list changes under a Shift-click range (sync) → the range uses the list as it is at that moment.
- Going offline in the middle of restoring several items → the items not yet restored stay selected with "needs the server", and Retry goes on with them.
- A very large selection (hundreds of items) → archive and move are local writes and sync as usual. Restores go one at a time with a running count.

## Out of scope
- Selecting in other lists (Projects, Clients, calendar, board cards). The shared piece makes them easy later.
- Add tag, remove tag and Pin for several notes.
- Selecting across folders, or the whole tree.
- Drag and drop of a selection.
- Undo.

## Open questions
None (Mihail, 2026-12-22).

## Build plan
Split on 2026-12-22 into three sub-specs in `planning/specs/select-several/`. The feature is small, so the shared piece and all the wiring into both screens go in the contract; the two tracks after it only fill their own new files and never touch the same file (only separate blocks of `App.css`). If running two agents costs more than it saves, 01 and 02 can run one after the other in one agent: neither depends on the other.

| Order | Sub-spec | Branch | Builds | Criteria |
|---|---|---|---|---|
| 1 | [[select-several/00-contract_spec]] | `feature/select-several-contract` | Selection rules + tests, bar, PC and phone gestures, Esc and Back, wiring into the Notes list and the Archive page | 1, 2, 6 (ranges, adding and removing) |
| 2a | [[select-several/01-notes_spec]] | `feature/select-several-notes` | Archive and Move to for several notes and folders | 3, 4, 6 (what counts as a loop) |
| 2b | [[select-several/02-archive-page_spec]] | `feature/select-several-archive` | Select all, restore several (one call per item), partial failure and Retry | 5, 6 (restore results) |

- Each branch starts from `feature/select-several`; 2a and 2b start after 1 is merged into it. All three merge back into `feature/select-several`, which merges into `main` when its tests pass.
- **No server change** (decided in 02: one restore call per item, no batch route).
- The Archive page selects by `module:id` and never looks at the type, so the "card" type the agile-dashboard work adds slots in with no change here.
- **Not built in this run:** nothing from the criteria. Not checkable tonight: long-press and the Back gesture in the real Android webview and the real Tauri shell (checked only in offscreen WebKit); that's the device check with Mihail.
- **Open for Mihail:** one selected folder still asks before archiving (01, Choices made overnight); the new UI texts listed in each sub-spec.

## Related
[[notes_spec]] · [[archive_spec]] · [[ui-design_spec]] · [[tasks]] · [[2026-10-21-sync-rxdb]] · [[notes-recordings_spec]] · [[select-several/00-contract_spec]] · [[select-several/01-notes_spec]] · [[select-several/02-archive-page_spec]]
