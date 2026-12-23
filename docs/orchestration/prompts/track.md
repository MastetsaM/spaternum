# Prompt template — Track builder

Fill the `{…}` parts. Process: [[process]].

---
You build one parallel track of the spaternum feature **{feature}**: **{track}**. Other agents build the other tracks at the same time in other worktrees.

**Setup.** Work only in `{worktree}` (branch `{branch}`, made for you from `{base}`). First `git log -1 --format=%H` must be `{base}`; otherwise stop and report. Read `CLAUDE.md`, `src/CONTEXT.md`, `planning/specs/{feature}_spec.md`, the contract `planning/specs/{feature}/00-contract_spec.md`, and your brief `planning/specs/{feature}/{subspec}`.
Commands: server `cd src/server && TEST_DATABASE={testdb} uv run --env-file .env pytest -q`; client `cd src/client && pnpm install --frozen-lockfile && pnpm test && pnpm exec tsc --noEmit`. If you run a server or the dev server, use ports {ports} only (Vite: `pnpm exec vite --port N --strictPort`, since the config pins 1420).

**Build** what your sub-spec says, against the contract as it is. If this brief and your sub-spec disagree, the sub-spec wins: follow it and flag the contradiction in your report. (Orchestrator: copy owned/forbidden lists from the sub-spec, don't rewrite them.) {extra}

**Rules:**
- Touch only your owned files. Never edit specs, except sections your sub-spec says you own (e.g. its Results section); report other spec problems instead. Tests of the contract that pin a placeholder you replace may be updated — say so. Never edit: `src/client/src/api/schema.ts`, migrations, other tracks' files: {forbidden}.
- Error handling is part of the job: every server call has a failure path the user sees; no edit is silently lost; bad input gets a clear 4xx; tests cover failure paths, not only the happy path.
- App-wide UX rules: Back button/history (`replace` for selection/focus changes), phone layout (< 700 px, long-press where the spec says), the existing look (`App.css` sections, existing components).
- Rules without I/O go in plain functions with `*_test.ts` / `*_test.py` tests.
- No new packages. Small commits with this trailer:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: {session}
  ```
- No merge, no push. Everything green (tests, `tsc`) before you finish.
- If the spec is wrong or silent on something that matters, make the smallest sensible choice, write it under "Choices", and keep going; stop only if continuing would waste the work.

**Report (under 300 words):** last commit; test counts; what's built; what's not and why; **Unsure** (anything another track or the orchestrator should check); **Choices** the spec didn't settle; what in this brief was missing or unclear.
---

## Related
[[process]] · [[orchestration-log]]
