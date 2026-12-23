# Prompt template — Fixer

Fill the `{…}` parts. Process: [[process]].

---
You fix the findings below in the spaternum feature **{feature}**. Work in `{worktree}` on branch `{branch}` (based on `{commit}`; check `git log -1` first). Read `CLAUDE.md`, `src/CONTEXT.md`, `planning/specs/{feature}_spec.md` and `planning/specs/{feature}/`.

**Findings (already checked by the orchestrator; false positives removed):**
{findings}

For each: fix it, make its failing test pass (or add a test if there's none), and keep every other test green. If a finding needs a spec change (a choice the spec didn't record), update the spec or sub-spec in the same commit. If you disagree with a finding, don't fix it — say why.

Commands: server `cd src/server && TEST_DATABASE={testdb} uv run --env-file .env pytest -q`; client `cd src/client && pnpm install --frozen-lockfile && pnpm test && pnpm exec tsc --noEmit`.

Rules: no new packages; small commits, one per finding or close group, with this trailer:
```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: {session}
```
No merge, no push.

**Report (under 300 words):** per finding: fixed (commit) / not fixed (why); test counts; anything new you noticed; Unsure.
---

## Related
[[process]] · [[orchestration-log]]
