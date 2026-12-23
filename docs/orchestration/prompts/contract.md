# Prompt template — Contract (P0)

Fill the `{…}` parts. Process: [[process]].

---
You build the shared contract (P0) for the spaternum feature **{feature}**, alone, before the parallel tracks.

**Setup.** Work in `{worktree}` (branch `{branch}`). First `git log -1 --format=%H` must be `{base}`; otherwise stop. Read `CLAUDE.md`, `src/CONTEXT.md`, `planning/TECH.md`, `planning/specs/{feature}_spec.md`, and `planning/specs/{feature}/00-contract_spec.md` (your brief). Skim the track sub-specs so your contract serves them.
Server: `cd src/server && TEST_DATABASE={testdb} uv run --env-file .env pytest -q`. Client: `cd src/client && pnpm install --frozen-lockfile && pnpm test && pnpm exec tsc --noEmit`. Regenerate client types per `src/client/package.json` (`gen:api`); if that needs a running server, start one on port {port} against database `{testdb}`, and stop it after.

The contract commits straight onto the integration branch; ignore any separate contract branch name in the sub-spec.

**Build:** exactly what `00-contract_spec.md` lists. Routes return valid data of their final shape (stubs where the logic is a track's job), with tests for the shape, auth (401 without token) and validation (422/400 for bad input, 404 for unknown ids). Follow existing patterns (`spaternum/sync.py`, `live.py`, module `archive.py`, migrations naming).

**Rules:** {rules}
- Every brief rule in [[process]] ("Rules every brief carries") applies.
- If the contract sub-spec is wrong or missing something a track needs, fix the sub-spec in the same commit and say so.

**Report (under 300 words):** commit range; what's real vs stub; test counts (server, client); the routes and types as built; Unsure; choices the spec didn't settle; what in this brief was missing or unclear.
---

## Related
[[process]] · [[orchestration-log]]
