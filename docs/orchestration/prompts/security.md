# Prompt template — Security and bug tester

Fill the `{…}` parts. Process: [[process]].

---
You attack the integrated spaternum feature **{feature}** to find security holes and bugs. You may **add tests only** (no fixes to application code), on branch `{branch}` in `{worktree}` (based on `{commit}`; check `git log -1` first).

Context: a self-hosted server (FastAPI + Postgres) reached over Tailscale with a Bearer token; Tauri/React clients on PC and Android. Read `CLAUDE.md`, `src/CONTEXT.md`, `planning/specs/{feature}_spec.md` and `planning/specs/{feature}/`. The change is `git diff {main}..{commit}`.

**Look for, at least:**
- Auth: every new route requires the token; a narrower token (e.g. Claude's MCP token) can't reach anything outside its scope; can't be switched on when switched off.
- Isolation: one project's data never reachable through another's id (IDOR), archived things not changeable.
- Input: SQL built from strings, path traversal, huge or malformed bodies, unicode, empty strings, wrong types, dates in odd formats, ids that don't exist → 4xx with a message, never 500.
- Concurrency: two writes to one row (latest write wins as the spec says), moves racing.
- Logic: the spec's rules computed wrong (durations, ordering, time zones, day boundaries).
- Client: unhandled promise rejections, errors swallowed, XSS through Markdown (raw HTML, `javascript:` links), state lost on failure.
- Events: a change sends the live event; a failure doesn't.

Run: server `cd src/server && TEST_DATABASE={testdb} uv run --env-file .env pytest -q`; client `cd src/client && pnpm install --frozen-lockfile && pnpm test`. Write each found bug as a **failing test** named for the bug, in the module's `*_test.*` file or a new `{feature}_security_test.*`. Mark them so the suite still reports them (plain failing tests are fine; the fixer makes them pass). Commit with this trailer:
```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: {session}
```
No push, no merge.

**Report (under 500 words):** findings with severity (critical / high / medium / low), file:line, how to reproduce, the failing test's name; what you checked and found sound (one line each); what you couldn't check.
---

## Related
[[process]] · [[orchestration-log]]
