# Sub-spec 01 — Notes list: archive and move several

Part of [[select-several_spec]] (section "Notes list"). Fills the actions in the Notes selection bar that [[select-several/00-contract_spec]] wires in. Everything here is a local write to RxDB, so it works offline and syncs later ([[notes_spec]], Offline and sync).

**Branch:** `feature/select-several-notes`, from `feature/select-several` after the contract is merged. Can run at the same time as 02: no shared files except separate regions of `App.css`.

## Owned files
- `src/client/src/screens/NotesSelection.tsx`: replaces the stub body; keeps its props (`selected`, `notes`, `folders`, `set`, `end`).
- `src/client/src/notes/several.ts`: adds the rules below next to the contract's key helpers (those stay as they are).
- `src/client/src/notes/several_test.ts`: new.
- `src/client/src/notes/store.ts`: no batch functions were added; the batch loop is `writeEach` in `notes/several.ts`, which calls the existing `archiveFolder` / `archiveNote` / `updateFolder` / `updateNote`. `store.ts` is changed only so a failed `archiveFolder` write doesn't leave the folder's contents hidden (security pass, 2026-12-23; tested in `notes/store_test.ts`).
- `src/client/src/screens/NotesScreen.tsx`: one small change after the security pass: a `notice` line on the page for failures that arrive after the bar is gone (below).
- `src/client/src/App.css`: only a block `/* Notes: several selected */` at the end of the `---- Notes ----` section.

## Forbidden files
`screens/NotesScreen.tsx` (wired by the contract), `select/**`, `screens/Archive*.tsx`, `archive/**`, `notes/notes.ts` (import from it, don't change it), `sync/**`, `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages. If a prop or a forbidden file must change, stop and report.

## Test setup
`TEST_DATABASE=spaternum_test_select_notes`. Spare ports: API on 8761, Vite on 1441 (`pnpm vite --port 1441 --strictPort`).

## Rules (`notes/several.ts`, pure, tested)
- `outermost(keys, folders, notes)`: drops every selected item that sits, at any depth, inside a selected folder (by the device's folder chain). Used by both actions: such an item goes along with its folder and nothing else is written for it.
  - A folder in a loop (A in B and B in A on this device, after two offline moves) is not "inside itself": selected alone it is kept. If both are selected, the first in the selection is kept and the other goes with it, so Archive or Move to Top level still writes something (security pass, 2026-12-23).
  - Why it matters: the server archives a folder's contents with the folder's time, so they come back together. A note written as archived separately would get its own time, its own Archive row, and stay archived when the folder is restored ([[notes_spec]], Archiving).
- `blockedTargets(folderIds, folders)`: the selected folders and all their sub-folders (`subFolderIds` from `notes.ts`). These are greyed (`disabled`) in the list.
- `moveCheck(folderIds, targetId | null, folders)`: `ok`, or the first selected folder the target would loop: target is that folder, or inside it. Top level never loops.
- `movePlan(keys, targetId, folders, notes)`: after `outermost`, the notes and folders to write; items already in the target (by their shown folder) are skipped, so nothing gets a needless write.
- `archiveQuestion(keys, folders, notes)`: which confirmation to show (below).

## Actions (`NotesSelection.tsx`)
**Archive** (button):
- One note → archives at once, no question (as archiving one note today).
- One folder → the same question as archiving one folder today: "Archive “X” with N sub-folders and M notes? Restore it from the Archive page." ([[notes_spec]], Also decided).
- More than one item → "Archive N items? Folders take what's inside them along. Restore them from the Archive page." N is the number selected.
- Inline confirmation in the bar area: danger **Archive** and **Cancel** ([[ui-design_spec]], no pop-ups).
- Writes with the existing `archiveFolder` / `archiveNote`, one after another, for `outermost` items only. A folder's contents disappear at once (the existing hiding of archived folders' contents) and leave the selection by the contract's prune.
- Then selecting ends.
- If there is nothing to write (shouldn't happen after the loop fix, but never silent), the bar says "Nothing to archive." and the selection stays.
- **Esc while the question is open** closes only the question; selecting stays on. A second Esc ends selecting.
- The bar's **Archive** button is plain; only the confirmation's **Archive** is red (danger).

**Move to** (a `<select>` in the bar):
- First option "Move to…" (does nothing), then Top level, then every folder indented by depth, as the single move shows them. `blockedTargets` are shown greyed and can't be picked.
- Picking a target runs `moveCheck` against the folders **as they are now**, then writes with `updateFolder` (parent) / `updateNote` (folder), one after another. No confirmation.
- A loop (only possible if sync changed the tree after the list was drawn) → nothing is moved, the selection stays, and the bar shows in `--error`: "Can't move “A” into “B”: “B” is inside “A”." or "Can't move “A” into itself."
- A target folder that left the device since the list was drawn → nothing is moved, the selection stays, and the bar says "That folder is no longer on this device."
- Every item already in the target → nothing is written, the selection stays, and the bar says "Already at the top level — nothing moved." or "Already in that folder — nothing moved."
- Then selecting ends.

While writes run, both actions are disabled and read "Archiving…" / "Moving…".

## Acceptance criteria
1. Vitest (`several_test.ts`): `outermost` with a note and a sub-folder inside a selected folder (any depth) and a note whose folder isn't on the device; `blockedTargets`; `moveCheck` for into itself, into a sub-folder two levels down, into a sibling, to Top level; `movePlan` skipping items already in the target; `archiveQuestion` for one note, one folder, several.
2. Archiving several notes and folders archives them all, folders with their contents; the right question shows (above). Offline it works and syncs later (checked with the server on 8761 stopped, then started).
3. A pinned note inside a selected folder, both selected from the top level: after Archive, restoring the folder from the Archive page brings the note back too, and there's no separate Archive row for the note.
4. Moving several notes and folders puts them all in the picked folder; contents of moved folders stay inside them. Greyed targets can't be picked; a loop found at write time is refused with the reason and nothing moves.
5. `pnpm test` and `pnpm build` pass; server tests pass on `spaternum_test_select_notes`.

## Errors and what must keep working
- **A local write fails** (RxDB error, e.g. storage full): keep going with the rest; the items that failed stay selected (the ones done leave by prune) and the bar shows "N couldn't be archived on this device: <error>" (or "moved"). Nothing is retried by itself.
- **A write fails after the bar is gone** (Back, Esc or ✕ while the writes ran): the same line shows on the Notes page itself (NotesScreen's `notice`, as the Archive page does), since there's no selection left to keep. It stays until the next Archive or Move to.
- **A folder archive fails:** the folder stays and so do its contents (the "archived on this device" note is taken back).
- **Offline:** nothing changes; RxDB pushes later. A server refusing a folder move (two devices moved folders into each other offline) behaves as today: that folder goes back to the server's place ([[notes_spec]], Edge cases). No new message.
- **Archived on another device mid-selection:** the row goes, prune drops it, the write for it is skipped (`archiveNote`/`archiveFolder` already do nothing for a missing row).
- Single-item archive and move in the tool panel keep working unchanged.

## Edge cases
- Folder and a note inside it selected (via Pinned): only the folder is written, for both actions.
- An archived folder hides its contents: rows inside it are never on screen, so can't be selected.
- Search results (notes only, from any folder): move and archive work the same; there are no folders to loop.
- Moving into the current folder: allowed; items already there are skipped. If every item is already there, nothing is written and the bar says so (above); selecting stays.
- Hundreds selected: writes go one by one; the bar shows "Archiving…" until done.
- Back during the writes: selecting ends; writes already started finish (they're local and quick). Failures then show on the page.
- The selection shrinks to one note while the question is open (that row left by sync): the question reads "Archive 1 item? Restore it from the Archive page."
- Phone under 700 px: the Move to drop-down fills the rest of the bar's second line, beside Archive (live check 2026-12-23).

## Out of scope
Tags and Pin for several notes. Undo. Drag and drop. Any server change.

## Choices made overnight
- **One selected folder still asks**, with its counts, as archiving one folder does today. The parent spec says the question shows only for more than one item; keeping the folder question avoids a folder with 50 notes going without a word. Open for Mihail.
- **Items inside a selected folder are not written at all**, for move as well as archive (they move with their folder).
- **Blocked targets greyed, not hidden**, as the parent spec says, while the single move hides them. Kept as written.
- **A failed local write leaves the item selected** with the reason, instead of ending selecting.
- **Changed in the security pass (2026-12-23), for Mihail to confirm:** an action with nothing to write says so instead of ending selecting ("Nothing to archive.", "Already at the top level — nothing moved.", "Already in that folder — nothing moved."); Esc closes the open question first; failures after the bar is gone show on the page; of two looped folders selected together, the first is kept.
- **New UI text:** "That folder is no longer on this device.", "Archive 1 item? Restore it from the Archive page.", "Archive", "Archive N items? Folders take what's inside them along. Restore them from the Archive page.", "Move to…", "Archiving…", "Moving…", "Can't move “A” into “B”: “B” is inside “A”.", "Can't move “A” into itself.", "N couldn't be archived on this device: <error>", "N couldn't be moved on this device: <error>".

## Related
[[select-several_spec]] · [[select-several/00-contract_spec]] · [[select-several/02-archive-page_spec]] · [[notes_spec]] · [[notes-recordings_spec]] · [[notes-order_spec]] · [[ui-design_spec]] · [[2026-10-21-sync-rxdb]]
