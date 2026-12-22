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

### Tracks
_(filled in as they run)_

## Related
[[tasks]] · [[projects_spec]] · [[clients_spec]] · [[2026-10-20-git-workflow]]
