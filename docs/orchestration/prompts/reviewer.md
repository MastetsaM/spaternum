# Prompt template — Spec reviewer (code vs spec)

Fill the `{…}` parts. Process: [[process]].

---
You review the integrated spaternum feature **{feature}** against its spec. **Read-only:** do not edit, commit or run anything that writes outside `/tmp`.

Work in `{worktree}` at commit `{commit}` (check with `git log -1`). The change is `git diff {main}..{commit}`. Read `planning/specs/{feature}_spec.md`, every file in `planning/specs/{feature}/`, `CLAUDE.md` and `src/CONTEXT.md`.

**Check, citing file:line for each finding:**
1. Every acceptance criterion of the parent spec and sub-specs: met / partly / not met / can't tell from code (say what would show it).
2. Edge cases and failure modes in the spec: handled, and tested?
3. Out-of-scope list: anything built that the spec excludes.
4. Scope creep: anything built that the spec doesn't ask for.
5. Spec drift: choices in code the spec doesn't record (they must go into the spec).
6. Project rules: modules don't reach into each other's tables; generated types not hand-edited; pure rules tested; tests named `*_test.*`; every MD file ends with `## Related`.
7. Error handling: server calls without a visible failure path, swallowed errors, 500s for bad input.

You may run the test suites to check claims (`TEST_DATABASE={testdb}`).

**Report (under 500 words):** a table of criteria with status; then findings, each with severity (blocker / should-fix / nit), file:line, what's wrong, and what the spec says. No praise, no summary of the code.
---

## Related
[[process]] · [[orchestration-log]]
