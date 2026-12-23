# Orchestration log

Notes from building features with Claude as orchestrator handing work to subagents. Raw material for the standard development loop (S5 in [[tasks]]); once that loop is written as a decision, this log keeps only what's new.

## 2026-12-22 — Warm-up fixes (live files, tabs, clients, phone chats)

**Shape:** like Projects: a contract step alone, then parallel tracks in their own git worktrees and branches, then integrate. Integration branch `feature/warm-up`; tracks branch off it after the contract.

### Contract (P0), done by the orchestrator alone
- Planning first: device-check results and Mihail's decisions went into `tasks.md` before any code, so the tracks start from written decisions, not chat.
- **All spec changes for every track were written in P0**, not by the tracks: [[projects_spec]] (Editing, side by side, phone, new Live updates section) and [[clients_spec]]. Reason: parallel tracks editing the same spec file conflict on merge, and the spec is the brief each track is checked against.
- Shared code in P0: the event format (`spaternum/live.py`, `src/sync/live.ts`, wired into the existing `/api/events` stream) and the clients API change (`archived_at`, archived clients found by id) with the regenerated `schema.ts`. Rule kept from Projects: generated types and shared wiring change only in P0 or at integration.
- A design choice changed during P0: Mihail picked "git hook" for push notifications; reading the code showed the hook would run on the Pi's host, outside the container, needing the API's port and token. Replaced by a server-side watcher of each project's `HEAD` that covers saves and pushes in one mechanism. Written into the spec with the reason. **Lesson:** a design picked in conversation is checked against the code before it becomes a brief.
- Time: about 30 minutes, most of it reading code to find causes (the Cancel-doesn't-reload bug, the 404 on archived clients).

- Found before handing out: parallel server tracks would wipe each other's test database (every run drops `spaternum_test`). Added `TEST_DATABASE`; each server track gets its own name. **Lesson:** before going parallel, check shared runtime resources (test database, ports, dev server), not only shared files.

### Hand-off
Four subagents, each in its own git worktree (`isolation: worktree`), started at once. Every brief had the same parts:
1. **Setup:** branch name, files to read (`CLAUDE.md`, `src/CONTEXT.md`, the exact spec sections), git-ignored files to copy (`.env`), install and test commands, its own `TEST_DATABASE`.
2. **What to build:** the user's own words for the problem, then the spec's behaviour, then pointers into the code (file, line, function) and what's already done in P0.
3. **Rules:** files it must not touch (specs, generated types, other tracks' files), where the shared file `ProjectScreen.tsx` is split between tracks, no new packages, small commits with the attribution lines, no merge or push, everything green before finishing.
4. **Stop conditions:** if the spec is wrong or a package seems needed, stop and report instead of deciding.
5. **Report:** under 300 words, fixed fields, plus "what in this brief was missing or unclear".

Tracks: A live files (server watcher + reader), B editor-style tabs, C client picker, D phone chats (server notify + phone; also asked to find the cause before fixing).

### Tracks
- **C (clients), first back, ~2 min:** merged cleanly; 210 client tests pass after the merge (the report said 213: **report counts are claims, the orchestrator re-runs**). Went slightly past the spec in a sensible way (archived client page read-only; "Client linked" when a client can't be loaded) and said so. Moved its part of `ProjectScreen.tsx` into `ProjectClient.tsx`, as the brief suggested.
- **Problem found by C: worktrees start from `main`, not from the orchestrator's current branch.** The brief said "you start at `feature/warm-up`"; it started at `main`, where the specs were still old. C noticed and reset; the other three were on the right base when checked. **Fix for the standard:** either merge the contract into `main` before going parallel (no: `main` only gets finished features), or every brief starts with "check `git log -1` shows commit X; if not, `git reset --hard X`", and the orchestrator verifies each track's base (`git merge-base --is-ancestor`) on its return.
- **B (tabs), ~4 min:** same wrong-base problem, reset by itself. **Merge conflict** with C in `ProjectScreen.tsx` (imports and state at the top), though both tracks stayed in their own regions: **the top of a shared file (imports, state) is shared too.** Resolved by hand in a minute; 224 tests after. B made sensible calls where the spec was silent (where the Files icon goes when split) and listed them, but one was wrong for the app: **every focus click added a browser history entry**; fixed at merge (replace, not push). **Lesson:** the brief should name the UX rules that apply everywhere (history, Back button), not only the feature's rules. B also flagged a real cross-track risk: moving a tab reloads its reader, so an unsaved edit (track A's area) is lost. Raised at integration.
- **D (phone chats), ~5 min:** found and listed the causes before fixing (the phone read the chats only on open, Refresh and inside the + wait; a timeout, one failed read, or a reused tmux name left the row stale), and ruled one out with evidence. Same import conflict at the top of `ProjectScreen.tsx`. One side effect only the orchestrator was placed to judge: the PC's chat report now needed the database, so with Postgres down the PC got 503s; changed at merge so only the event needs it. **Lesson:** a brief should state what must keep working when things fail (here: "the report works without the database"), or the track can't know it's a constraint. D flagged it as "unsure", which is what made it catchable: **asking for an "unsure" field pays off.**
- **A (live files), last, ~7 min:** the biggest track (server thread + reader). Merged with no conflict (it never touched `ProjectScreen.tsx`). It checked its own work end to end in offscreen WebKit against a real server, unasked, using the method in memory; that caught timing cases (a 409 arriving before the event) that unit tests wouldn't.

### Integration (orchestrator)
- All four merged: 123 server, 230 client tests, build passes.
- **Cross-track fix:** B's tab moves remounted A's reader and lost an unsaved edit. Neither track could fix it alone; the orchestrator added kept drafts (by project and file) so a remounted reader picks the edit up. **Lesson:** interactions between tracks are the orchestrator's job; collect every track's "unsure" list and read them side by side.
- **Rendered check** in WebKit against a scratch server and database on spare ports: client panel, Open → filtered Archive, grid name, split/focus/close, draft kept across a move, chats event on the real stream. Two first failures were the test's own fault (a stub returning null where the PC app returns a list; side focus listens to mousedown, not click). **Lesson:** when a rendered check fails, rule out the harness before blaming the code.
- **Spec catch-up:** choices the tracks made where the spec was silent went into the specs at integration (Files icon placement when split, Save off while the bar shows, the read-only archived client page, the chat report without a database).
- Not checkable here: the phone (Android webview, `visibilitychange` after the Claude app), the real Tauri shell, the Pi. Those are the device check.

### Numbers
- Wall time from "let's start" to integrated: about 50 minutes. Contract ~25, tracks ran in parallel ~7 (slowest), merges and integration ~20.
- Merge conflicts: 2, both in the imports/state at the top of `ProjectScreen.tsx`.
- Fixes the orchestrator made at merge: 3 (history entries, chat report needing the database, draft lost on move). All three came from the tracks' own "unsure"/"choices" notes or from reading their diffs, not from tests.

### Device check (Mihail, same day): mostly failed
- Works: the client picker. Fails: files don't sync between devices; the newer-version bar appears on Edit and on Save, and "Load it / Keep mine" wasn't understood; a chat made from the phone doesn't appear in the **PC's** tabs until leaving the project; a chat ended on the PC stays on the phone.
- **What the loop missed, and why:**
  1. **Scope narrowed in my own spec.** Mihail said the new chat's tab didn't show; I wrote "the phone's icon row updates" and never looked at the PC's tab row, which reads tmux only when the page opens. The track built exactly the spec. **Lesson:** the spec restates the user's complaint for every device it touches before narrowing it; the device check list is written from the complaint, not from the spec.
  2. **Every check ran on the PC against a local server.** The real path (Pi behind `tailscale serve`, Android webview, old files, two real devices) was never in the loop, and that's where it broke. **Lesson:** "tests pass + rendered locally" is not "works"; the report to the user says which paths were not checked, up front, and the standard loop needs a check against the real server before the device check (needs a read-only way to see the Pi's logs and events).
  3. **UX wording chosen by the orchestrator, not the user.** "Load it / Keep mine" was invented in the contract step. **Lesson:** new UI text and controls are shown to the user (a sketch or a rendered screenshot) before the tracks start.
- **Debugging without the Pi:** a theory (the webview caching old files, since `FileResponse` sends `Last-Modified` and no `Cache-Control`) looked right and was **tested before claiming**: reproduced on the old code in WebKit, the file updated anyway, so the theory was wrong for the PC. Kept `no-store` as a safe default, not as "the fix". **Lesson:** reproduce the old behaviour first; a fix for an unreproduced cause isn't a fix.
- **Found with two log greps from Mihail:** no watcher lines (nothing had moved) and every save 409 with no success in between. The server's version is a hash of the bytes, so a device was sending a stale version; the PC's cache holds no file responses, which points at the phone's webview cache (unverified; Android can't be inspected from here). Fixed whatever the source: never cached, ✎ reads fresh, and a refused save whose file still equals the edit's starting text goes through. Tested by forcing a stale version in WebKit. **Lesson:** asking the user for one targeted log line at a time, each chosen to split the possible causes in two, beat theorising; and **logs should carry the values that decide an outcome** (now both versions on a refused save).
- **Second log line named the stale version:** `sent 696135…` is `.gitignore` before Mihail's 13:53 edit. The PC app had run since 12:58, and its Update only hot-swaps code (Vite/React Fast Refresh keeps screen state), so a reader opened before 13:53 could keep its old version through every update. Fix: Update reloads the whole page. **Lesson:** "deployed" means the running process restarted, not that the code was pulled; the device check starts with a full restart of every client, and the standard loop says so.

## 2026-12-22/23 — Overnight run: four specs, unattended

**Ask (Mihail, 23:30):** split each prepared spec into sub-specs, build them with agents, review code against spec, test for security and bugs, handle errors, keep going after the 2am session reset, document what went wrong and update the prompts. He was asleep: nobody could answer questions. Full timeline: `docs/orchestration/run-2026-12-22.md`. Process and brief templates written for this run: `docs/orchestration/process.md`, `docs/orchestration/prompts/`.

**Shape per feature:** analyst (sub-specs in `planning/specs/<feature>/`) → contract alone → tracks in parallel → merge → spec reviewer + security/bug tester in parallel → one fixer with both lists → live check (real local server, offscreen WebKit, a real MCP client for the board) → merge into **local** `main`. Nothing pushed or deployed.

### What changed from the warm-up run, and why it worked
- **The orchestrator makes every worktree itself** from the integration branch (`git worktree add -b … <base>`), and every brief starts with "`git log -1` must be <hash>". Last time `isolation: worktree` started tracks from `main`. Wrong-base problems tonight: zero.
- **Contract owns all wiring** (routes, nav entries, tab slots, empty components), so tracks only fill their own files. Merge conflicts across 13 track merges: zero inside a feature; `App.css` always auto-merged.
- **Review and attack as separate agents** after integration found real bugs that tests and tracks had missed, in every feature: a folder loop that made Archive silently do nothing; NUL bytes → 500; `spec_path` not confined; an edit racing an archive; a save committing other staged files; one odd tmux name sinking the whole chat report; a far-out timestamp that blocks every device's sync forever (shared `sync.py`, so notes and calendar too).
- **Live checks after the fix round** caught two server-wide issues outside every spec (read-after-write race in `get_conn`; a 9–22 s late second SSE event in WebKit). Both were left for Mihail: one as a ready `fix/` branch, one as a note.

### What went wrong
1. **My briefs contradicted the sub-specs** three times ("4 restores at a time" vs "one at a time"; "a live-event failure must not fail the write" vs NOTIFY inside the transaction; "never edit specs" vs a sub-spec owning its Results section). The tracks followed the sub-spec and flagged it, as asked. **Fix:** track template says the sub-spec wins; owned/forbidden lists are copied from the sub-spec, never rewritten in the brief.
2. **Owned files differed between brief and sub-spec** (`store.ts` allowed in one, forbidden in the other) → the batch loop landed in the screen. Same fix.
3. **`docs/orchestration/` was untracked**, so worktrees didn't have it. Briefs now give its absolute path in the main checkout.
4. **The shared scratchpad** wasn't mentioned; agents might have collided. Each brief now names its own scratch subfolder.
5. **Vite pins port 1420**; briefs must say `--port N --strictPort`.
6. **Cross-feature file overlap** (agile, ai-menu and money all touch `App.tsx`, `main.py`, `ProjectScreen.tsx`, `src/CONTEXT.md`): the ai-menu and money contracts waited for agile's integration, then were started on top of the integrated agile commit instead of waiting for `main` (saved ~15 min). The only real conflict was `src/CONTEXT.md`, where two features rewrote the same table row. **Lesson:** CONTEXT rows are shared across features; add a row, don't rewrite one.
7. **Usage limits stopped the run twice**: the 5-hour limit at ~01:50 (three money tracks) and the weekly limit at ~02:30 (both fixers, until 06:00). Uncommitted work survived in the worktrees, and `SendMessage` resumed each agent with its context; none restarted from zero. The watchdog fired repeatedly while blocked (harmless). **Fix for next time:** the watchdog prompt should check whether the last failure was a usage limit and wait for its reset time; and running six agents at once burns the 5-hour budget fast. The run should plan for the budget, not only the clock.
8. **Report counts are still claims**: every merge was re-run by the orchestrator; no count was wrong tonight, but the rule stays.

### Numbers
- 4 specs, 15 sub-specs, ~40 agents (4 analysts, 4 contracts, 12 tracks, 4 reviewers, 4 testers, 4 fixers, 3 live checks, 1 fix branch, resumes).
- Wall time 23:34–~08:10 including ~4.5 h blocked by the weekly limit.
- The read-after-write race showed up for real in Money's budgets (a saved budget didn't appear): fixed inside Money; the general fix waits on `fix/commit-before-response`.

### The day after (2026-12-23)
- Mihail's follow-ups were small and done directly, without agents: each a branch, tests, a WebKit check, merge, push when asked. Orchestration pays off for whole specs, not for one-screen changes.
- A setup step that asks Mihail to edit shell and desktop files (the Claude token) was a design smell: he asked for it in Settings, and the app now hands the token to chats itself. Lesson for analysts: when a feature needs manual setup, first ask whether the app can do it.
- Open items now go on the project's board (via the board's MCP) instead of `tasks.md` and run files: [[open-items-2026-12-23]].

## Related
[[tasks]] · [[projects_spec]] · [[clients_spec]] · [[2026-10-20-git-workflow]]
