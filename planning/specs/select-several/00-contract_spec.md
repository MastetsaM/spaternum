# Sub-spec 00 — Contract: the shared selection piece

Part of [[select-several_spec]]. Builds the piece both lists share: the selection rules, the bar, the PC and phone gestures, and the wiring into the Notes list and the Archive page. The actions themselves (archive, move, restore) are filled in by [[select-several/01-notes_spec]] and [[select-several/02-archive-page_spec]], each in its own files.

**Branch:** `feature/select-several-contract`, from `feature/select-several`. Runs first and alone; 01 and 02 start from its merged result.

**No server change.** Restore goes through the existing route, one call per item (reasons in [[select-several/02-archive-page_spec]]). Nothing under `src/server/` changes in this whole feature.

## Owned files
New:
- `src/client/src/select/selection.ts`: the rules, pure functions, no React.
- `src/client/src/select/selection_test.ts`: Vitest for them.
- `src/client/src/select/useSelection.ts`: the React hook: state, gestures, Esc, Back.
- `src/client/src/select/SelectBar.tsx`: the bar.
- `src/client/src/notes/several.ts`: only the key helpers below (01 adds the rest).
- `src/client/src/archive/several.ts`: only `itemKey` (02 adds the rest).
- `src/client/src/screens/NotesSelection.tsx`: a stub that renders nothing (01 fills it).
- `src/client/src/screens/ArchiveSelection.tsx`: a stub with only a Select all button (02 fills it).

Changed:
- `src/client/src/screens/NotesScreen.tsx`: `ListView` and `NoteRow` only (imports, the hook, row props, checkbox, bar). The editor, `FolderDetails` and `NoteDetails` are not touched.
- `src/client/src/screens/ArchiveScreen.tsx`: the hook, row props, checkbox, bar; the per-row Restore is hidden while selecting.
- `src/client/src/App.css`: one new section `/* ---- Selecting (select-several_spec.md) ---- */` right after "Shared pieces", plus phone rules inside it with its own `@media (max-width: 700px)`.
- `src/CONTEXT.md`: one row each for `select/`, `notes/several.ts`, `archive/several.ts`, `NotesSelection.tsx`, `ArchiveSelection.tsx`.

## Forbidden files
`src/server/**`, `notes/notes.ts`, `notes/store.ts`, `archive/archive.ts` (the agile-dashboard work adds the "card" type there), `sync/**`, `layout/**`, `api/**`, `package.json`, `pnpm-lock.yaml`. No new packages. If one of these has to change, stop and report.

## Test setup
- `TEST_DATABASE=spaternum_test_select_contract` for the server suite (it must still pass; nothing in it changes).
- Spare ports: API on 8760, Vite on 1441 (`pnpm vite --port 1441 --strictPort`; the config's fixed 1420 is for `pnpm tauri dev` and stays free).

## Keys
Every selectable row has a string key, unique on the page:
- Notes: `note:<id>` and `folder:<id>` (`noteKey(id)`, `folderKey(id)`, `parseKey(key) → {kind: "note" | "folder", id} | null` in `notes/several.ts`).
- Archive page: `<module>:<id>` (`itemKey(item)` in `archive/several.ts`). The key never looks at `type`, so a new type from a new module (the agile-dashboard "card") is selectable and restorable with no change here.

## Rules (`select/selection.ts`)
State: `{ selected: string[] /* in screen order */, anchor: string | null /* last clicked */ }`. Selecting is on exactly while `selected` is not empty.
- `toggle(state, key, order)`: adds or removes one key; the anchor becomes this key.
- `range(state, key, order)`: adds every key between the anchor and `key`, both included, in screen order, in either direction. It **adds** to what's selected; it doesn't drop anything. With no anchor, or an anchor no longer on screen, it acts like `toggle` adding the key.
- `click(state, key, {ctrl, shift}, order)`: what a click does:
  - not selecting, plain click → `null` (the caller opens the item as today);
  - shift → `range`; ctrl (or meta) → `toggle`;
  - selecting, plain click or tap → `toggle`.
- `prune(state, order)`: drops keys no longer on screen (archived, moved, or filtered away by sync), keeps screen order, drops the anchor if it's gone.
- `selectAll(order)`, `clear()`.
- `order` is always the list as it is at that moment, so a list that changed under a Shift-click uses the new order.

## Hook (`select/useSelection.ts`)
`useSelection(order: string[])` returns `{ selecting, selected, count, isSelected(key), rowProps(key), checkboxProps(key, label), selectAll(), set(keys), end() }`. `set([])` ends selecting.
- **Prune** runs whenever `order` changes. If that empties the selection, selecting ends.
- **Row props** go on the row's `<li>`: click (with Ctrl/Shift), long-press, `aria-selected`, and a `selected` class. While selecting, and for any Ctrl/Shift click, the click is stopped before the row's link, so nothing opens.
- **Checkbox:** a real `<input type="checkbox">` placed before the row's link, not inside it (an input inside `<a>` isn't valid). `aria-label` = "Select <title>". Clicking it toggles (as Ctrl-click does).
- **Long-press (touch and pen only):** 500 ms without moving more than 10 px starts selecting with that row. Moving further cancels it, so scrolling still works. The click that follows the press is ignored, so the row doesn't toggle straight off. `contextmenu` is prevented on rows, and rows get `user-select: none; -webkit-touch-callout: none`, so Android shows no menu or text selection.
- **Esc** (keydown on `window`) ends selecting.
- **Back (phone):** when selecting starts, the hook pushes one history entry (same path and search, `state: { selecting: <n> }`), the way the calendar marks its form ([[calendar_spec]]). Back pops it and selecting ends, the page stays.
  - When selecting ends any other way (✕, Esc, an action finished, empty), the hook goes back one step only if the current entry is still the one it pushed (`location.key` matches). Otherwise it just clears.
  - Coming back later to an old entry with that state shows the list with nothing selected.
- **Leaving the page** (route or folder change): the state is dropped; no history step.
  - A link followed while selecting (up a folder, the tree, the sections) **replaces** the pushed entry instead of pushing on top of it, so no stray entry is left behind: Back from the new page goes to the page as it was before selecting. Added while building: without it, every link followed mid-selection left a dead "selecting" entry in history.
- `end()` clears and handles history as above.

## Bar (`select/SelectBar.tsx`)
`<SelectBar count={n} onClose={end}>actions</SelectBar>`: "**N selected**", the actions (children), and an icon button ✕ (`aria-label` "Stop selecting"). Flat, `--line` bottom border, like the rest ([[ui-design_spec]]). On the phone the actions wrap to a second line; the count and ✕ stay on the first.

## Wiring (this track does it, so 01 and 02 only fill their own files)
**Notes list (`ListView`):**
- `order` = Pinned rows, then the sub-folder rows, then the note rows, as keys.
- Every note row (`NoteRow`, in Pinned and the list) and folder row gets `rowProps` and the checkbox.
- While selecting, the bar takes the place of the New note / New folder buttons, the New folder name box and search (hidden, not just disabled, so search can't change the list under the selection). Record (phone) stays, so a running recording can still be stopped. The location row stays; going up a folder leaves the page view and ends selecting.
- The bar's children: `<NotesSelectionActions selected={keys} notes={notes} folders={folders} set={set} end={end} />` with `notes`/`folders` from `useNotesAndFolders()` (archived-folder contents already hidden). `set` was added while building: in search results moved notes stay on screen, so after a partial failure only `set` can keep just the failed ones selected.

**Archive page:**
- `order` = the keys of the rows shown, in list order.
- Every row gets `rowProps` and the checkbox. While selecting, the per-row Restore button is hidden, so a single restore and a run of several can't overlap.
- While selecting, the bar takes the place of the filter row (so the filter can't change under the selection).
- The bar's children: `<ArchiveSelectionActions settings={settings} selected={selectedItems} selectAll={selectAll} set={set} removeRows={(keys) => …} notice={(text, error) => …} end={end} />`. `removeRows` drops those rows from `items`. `notice` shows a line on the page under the bar or filter row (`--error` when `error`, else `--muted`; `""` clears it) that stays after selecting ends. Added while building: when every item is restored, or ✕/Esc/Back stop a run, selecting ends and the bar (with `ArchiveSelectionActions`) unmounts, so the summary can't live inside it. A single Restore clears it.
- The stub renders only **Select all**; 02 adds Restore and the results.

Prop changes needed later are made by this contract's owner, not by 01 or 02 (they stop and report).

## Acceptance criteria
1. Vitest (`selection_test.ts`): toggle adds and removes; range in screen order both ways, with others kept; range with no anchor or a vanished anchor; ctrl click starts selecting; a plain click when not selecting returns `null`; prune drops vanished keys, keeps order and empties to "not selecting"; selectAll.
2. PC (offscreen WebKit is enough tonight): the checkbox shows on hover of a row and on every row while selecting; Ctrl-click and Shift-click select without opening anything; a plain click while selecting toggles.
3. Phone width (under 700 px, emulated touch): a 500 ms press starts selecting; a moved finger doesn't; taps then toggle; no context menu.
4. The bar shows the count; ✕, Esc and Back end selecting; Back doesn't leave the page and leaves no extra history step after ✕.
5. Not selecting, both lists behave exactly as before: a tap opens a note or folder; Restore per row works.
6. `pnpm test` and `pnpm build` pass; server tests pass on `spaternum_test_select_contract`.

## Errors and what must keep working
- The hook does no I/O. If a list stops updating (database error), the selection simply stays; nothing is written by this track.
- History step skipped when the entry isn't ours, so selecting never goes back past the current page.
- If the bar or hook throws, the app's error boundary shows it (`errors.tsx`); opening notes must not depend on the hook when not selecting (`click` returns `null` → the link works as today).

## Edge cases
- A selected row disappears (synced from another device) → pruned; if none left, selecting ends.
- The same note can't appear twice on screen (at the top level a pinned note shows only in Pinned), so keys are unique. If that ever changes, `order` takes the first place.
- Shift-click after the anchor was pruned → acts like a Ctrl-click.
- Phone layout under 700 px: the checkbox column is hidden until selecting; rows keep their height.
- Long-press on a folder row selects it; it never opens it.

## Out of scope
The actions (01, 02). Selecting in other lists. Keyboard selection with arrow keys. Drag of a selection.

## Choices made overnight
- **Shift-click adds the range** to what's selected and drops nothing, unlike file managers that replace the selection. Reason: one rule for touch-less and mouse use, and nothing picked is lost by a slip.
- **A plain click while selecting toggles** on the PC too, matching the phone's tap. Reason: no accidental opening mid-selection.
- **Long-press = 500 ms, 10 px slop.** The calendar uses 300 ms for creating events; a selection gesture is better a little slower so scrolling stays easy.
- **The bar hides search and the filter row** while selecting, instead of letting them change the list. Reason: the spec says selecting stays in the list on screen.
- **Back is a pushed history entry.** Only way the Android back gesture can be caught in the webview without new packages. Unsure until checked on the phone.
- **New UI text:** "N selected", ✕ labelled "Stop selecting", checkbox labelled "Select <title>", "Select all".
- **Built 2026-12-22:** Ctrl/Cmd both count as Ctrl. A long-press while already selecting adds the row (never removes it). The checkbox with Shift held selects a range, like Shift-click. On the PC the checkbox column keeps its width when hidden (`visibility`), so titles don't jump on hover; it also shows when the row has keyboard focus. A selected row gets the `--panel` background.

## Related
[[select-several_spec]] · [[select-several/01-notes_spec]] · [[select-several/02-archive-page_spec]] · [[ui-design_spec]] · [[notes_spec]] · [[archive_spec]] · [[calendar_spec]] · [[CONTEXT]]
