# Sub-spec 02 — Archive page: select all and restore several

Part of [[select-several_spec]] (section "Archive page"). Fills the actions in the Archive page's selection bar that [[select-several/00-contract_spec]] wires in. The page is online only ([[archive_spec]]).

**Branch:** `feature/select-several-archive`, from `feature/select-several` after the contract is merged. Can run at the same time as 01.

## No batch route: decided
The client calls the existing `POST /api/archive/{module}/{id}/restore` once per item, one after another. Reasons:
- Each item gets its own answer, so partial failure (one item fails, the rest are restored) needs no new response format.
- The 404 "already restored" rule already exists per item and stays the same.
- No server, schema or OpenAPI change, so nothing to deploy to the Pi first and no clash with the agile-dashboard work in the archive module.
- One user, and a restore is a few milliseconds of SQL; even a few hundred calls over Tailscale finish in seconds, with a running count.
Cost accepted: not one transaction, so going offline mid-way leaves part restored. That's fine because nothing is lost and Retry goes on.

## Owned files
- `src/client/src/screens/ArchiveSelection.tsx`: replaces the stub body; keeps its props.
- `src/client/src/archive/several.ts`: adds the rules below next to `itemKey` (unchanged).
- `src/client/src/archive/several_test.ts`: new.
- `src/client/src/App.css`: only a block `/* Archive: several selected */` at the end of the `---- Archive ----` section.
- `src/client/src/screens/ArchiveScreen.tsx`: changed after the security pass (2026-12-23) only in the single Restore: keyed by `itemKey`, and a 2xx without JSON counts as restored.

## Forbidden files
`archive/archive.ts` (import `restore`, `errorMessage`, `itemTitle` from it; the agile-dashboard work changes its filters and labels), `screens/ArchiveScreen.tsx` (wired by the contract), `select/**`, `screens/Notes*.tsx`, `notes/**`, `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages. If a prop or a forbidden file must change, stop and report.

## Test setup
`TEST_DATABASE=spaternum_test_select_archive`. Spare ports: API on 8770, Vite on 1442 (`pnpm vite --port 1442 --strictPort`).

## Rules (`archive/several.ts`, pure, tested)
- `restoreSeveral(items, restoreOne, onProgress, stopped)`: restores one item at a time, in list order. `restoreOne` is injected (the real one is `restore` from `archive.ts`), so tests need no server. Result per key:
  - `restored` (any 2xx, even when the body isn't JSON), `already` (404 → `restore` returns false);
  - `offline` (`ApiError` status 0): this item and every one not tried yet are marked `offline`, and the run stops;
  - `401`: the run stops; that item and the items not tried stay **selected**, so Restore can go on with them once the token is fixed (the app opens Settings, as everywhere);
  - any other error → `failed` with `errorMessage(e)`, and the run goes on.
  - `stopped()` true (selecting ended, page left) → stop after the current call; items not tried keep no result.
- `summary(results)`: the one line shown after a run (texts below), with failures grouped by reason.
- Nothing in here switches on `type`, so new types (the agile-dashboard "card") work untouched.

## Actions (`ArchiveSelection.tsx`)
- **Select all:** selects every row the current filter shows (the contract's `selectAll`).
- **Restore** (no confirmation, as today): runs `restoreSeveral` on the selected items. While it runs the bar reads "Restoring 3 of 40…" and Restore and Select all are disabled. ✕ stays usable and stops the run after the current call.
- After the run:
  - `restored` and `already` rows leave the list (`removeRows`).
  - `failed` and `offline` items stay selected (`set`); everything else leaves the selection. If nothing is left, selecting ends.
  - The summary shows under the bar: `--muted` when all went well, `--error` when something is left. **Retry** is the Restore button relabelled: it reads "Retry" while the selection is exactly what the last run left, and runs Restore again on it; change the selection and it reads "Restore" again.
  - When selecting has ended (all done, or ✕/Esc/Back stopped the run), the bar is gone, so the summary goes through the contract's `notice` prop, which shows it on the page. After the component unmounts, a run must not call `set` (that would start selecting again).

## Acceptance criteria
1. Vitest (`several_test.ts`): all restored; a 404 counts as done; a 500 on one item, the rest restored, the failed one reported with its reason; status 0 mid-way marks the rest `offline` and stops; 401 stops; `stopped()` stops after the current item; summary texts for each case; keys from two modules with the same id stay apart.
2. With the server on 8770: Select all under a filter (e.g. Recordings) selects exactly those rows; Restore brings them all back and they leave the list.
3. A recording and its separately archived note both selected: both leave the list, no error (the note's 404 is "already").
4. Server stopped mid-run (or first call failing with status 0): the rest stay selected with "need the server"; after starting the server, Retry finishes them.
5. Without selecting, the single Restore per row behaves as before.
6. `pnpm test` and `pnpm build` pass; server tests pass on `spaternum_test_select_archive`.

## Errors and what must keep working
- **Offline at the start:** the first call fails with status 0, so nothing is restored and everything stays selected with the offline line and Retry.
- **Offline mid-way:** done items leave; the rest stay selected; Retry goes on with them.
- **Server error on some items:** they stay selected with the reason; the others are restored.
- **Token rejected (401):** the app's own handling opens Settings; the run stops. Summary: "The server rejected the token — N not restored, still selected. Check Settings."
- **A bug in the run itself** (not a call's error): nothing is removed, everything stays selected, and the line reads "Restoring stopped: <error>".
- **Page left mid-run:** stops after the current call; items restored so far are restored on the server and come back through sync.
- The list isn't reloaded after a run (as today's single restore). An unselected row brought back by another item's restore stays until the page loads again; its own Restore then says "already restored", as today.

## Edge cases
- Same id in two modules: keys are `module:id`, so they never mix.
- Hundreds selected: one call at a time with the running count; no parallel calls, so the Pi isn't flooded.
- Back or Esc during a run: same as ✕ (stops after the current call, shows the summary of what was done, ending "Stopped — N not tried.").
- The single Restore per row drops only its own row and marks only its own button busy, by `module:id` (security pass, 2026-12-23).
- Phone under 700 px: Select all and Restore wrap to the bar's second line; the summary wraps below.

## Out of scope
A batch restore route. Undo. Reloading the list after a run. Deleting for good.

## Choices made overnight
- **Per-item restore, no batch route** (reasons above).
- **Stop at the first offline answer** instead of trying every remaining item: if the server isn't reachable, the next calls won't work either and each would wait for its timeout.
- **Other errors don't stop the run**: one bad item shouldn't block the rest.
- **The per-row Restore button is hidden while selecting** (contract), so only one run goes at a time.
- **Changed in the security pass (2026-12-23), for Mihail to confirm:** a 2xx whose body isn't JSON counts as restored (for one item and for several); untried items after a 401 stay selected (this spec said "stay as they are").
- **New UI text:** "The server rejected the token — N not restored, still selected. Check Settings.", "Stopped — N not tried.", "Restoring stopped: <error>", "Select all", "Restore", "Restoring 3 of 40…", "Restored 5.", "Restored 5. 2 were already restored.", "Restored 5. 2 couldn't be restored (Server error 500) — still selected.", "Restored 3. 4 need the server — still selected.", "Retry".

## Later
- URL-encode `module` and `id` in the restore path (`restore` in `archive/archive.ts`). Left for later because another feature edits `archive.ts` at the same time; ids are UUIDs and modules are fixed names today.

## Related
[[select-several_spec]] · [[select-several/00-contract_spec]] · [[select-several/01-notes_spec]] · [[archive_spec]] · [[notes-recordings_spec]] · [[agile-dashboard_spec]] · [[ui-design_spec]] · [[2026-10-20-architecture-modular-monolith]]
