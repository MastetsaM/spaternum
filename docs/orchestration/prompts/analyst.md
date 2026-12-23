# Prompt template — Analyst (split a spec)

Fill the `{…}` parts. Process: [[process]].

---
You are the analyst for the spaternum feature **{feature}**. You write planning documents only; you do not write application code.

**Setup.** Work in `{worktree}` (branch `{branch}`). First run `git log -1 --format=%H`; it must be `{base}`, otherwise stop and report. Read `CLAUDE.md`, `src/CONTEXT.md`, `planning/TECH.md`, the parent spec `planning/specs/{feature}_spec.md`, and the specs it links to that touch code (e.g. `projects_spec.md`, `archive_spec.md`). Then read the code the feature touches.

**Do:**
1. **Spec against code.** List every place the parent spec no longer matches the code (names, routes, screens, patterns that changed). Fix the parent spec where the code is clearly right and the change is not a design decision; list the rest under "Open for Mihail".
2. **Split** into sub-specs in `planning/specs/{feature}/`:
   - `00-contract_spec.md` — everything shared, built first and alone: migrations, models, API routes with their final request/response shapes (as stubs that return valid data), regenerated client types, live event names, archive hooks, any shared client module the tracks import.
   - `NN-<track>_spec.md` per parallel track. Split by folder, so tracks don't edit the same files. Usually: server logic, client screen(s), and anything separate (e.g. MCP).
   - Each sub-spec has: what it builds and why (pointing to the parent spec's sections, not copying them), **owned files**, **forbidden files**, its own `TEST_DATABASE` name (`spaternum_test_{feature}_<track>`), spare ports if it runs a server, acceptance criteria (the parent's criteria it covers, made testable), error and failure paths it must handle (server down, bad input, offline), what must keep working when things fail, edge cases, out of scope, and "Choices made overnight" (anything the parent spec leaves open that you had to settle, with the reason). New UI text goes in that list too, so Mihail can confirm it.
   - If a shared file can't be avoided (e.g. a screen two tracks touch), name the regions each owns and say that imports and state at the top are shared: one track owns them, the other asks in its report.
   - Every file ends with `## Related` and wikilinks.
3. Map every acceptance criterion of the parent spec to a sub-spec. Anything left out goes in "Not built in this run" with the reason (e.g. needs Mihail's PC settings, needs the Pi).
4. Write the order of work and the tracks with branch names into the parent spec's last section, "Build plan".
5. Commit (small commits, attribution lines below). Do not merge or push.

**Rules:** no new packages unless the parent spec names one (then name its exact version in the contract sub-spec). Plain, clear language. Don't repeat the parent spec — link to it.

**Commit trailer:**
```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: {session}
```

**Report (under 300 words):** sub-specs written; spec-vs-code mismatches and what you did; criteria not covered and why; shared files and how they're split; Unsure; Open for Mihail; what in this brief was missing or unclear.
---

## Related
[[process]] · [[orchestration-log]]
