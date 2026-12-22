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

## Related
[[tasks]] · [[projects_spec]] · [[clients_spec]] · [[2026-10-20-git-workflow]]
