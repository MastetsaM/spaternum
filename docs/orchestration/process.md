# Orchestration process

How Claude builds a spec with subagents: split, build, review, test, fix, integrate. Written 2026-12-22 for the first overnight run, from the lessons in [[orchestration-log]]. The brief templates live in `docs/orchestration/prompts/`. When a run teaches something new, update this page and the template in the same commit, and add a line to [[orchestration-log]] saying what changed and why.

## Roles
| Role | Who | Writes code? | Template |
|---|---|---|---|
| Orchestrator | the main Claude session | only merges and small fixes at merge | — |
| Analyst | subagent | no; writes sub-specs and the split | `prompts/analyst.md` |
| Contract (P0) | subagent, alone | shared code: migrations, API stubs, generated types, events | `prompts/contract.md` |
| Track builder | subagents in parallel | its own folders only | `prompts/track.md` |
| Spec reviewer | subagent, read-only | no | `prompts/reviewer.md` |
| Security and bug tester | subagent | tests only (failing tests that show a bug) | `prompts/security.md` |
| Fixer | subagent | fixes the reported findings | `prompts/fixer.md` |

## The loop, per spec
1. **Analyse and split.** The analyst checks the spec against the code as it is now, lists mismatches, and writes sub-specs in `planning/specs/<feature>/`: one for the contract (P0) and one per track, each with its owned files, forbidden files, test database name and acceptance criteria taken from the parent spec. Anything the parent spec doesn't settle goes into a "Choices made overnight" list in the sub-spec, never silently into code.
2. **Orchestrator checks the split**: tracks touch different files; the top of a shared file (imports, state) counts as shared; shared runtime resources (test database, ports, dev server) are given out per track.
3. **Contract (P0), alone**, on the integration branch `feature/<feature>`. Everything shared lands here: migrations, models, API routes as stubs with their final shape, regenerated `schema.ts`, live event names, archive hooks. Tests green before going on.
4. **Tracks in parallel.** The orchestrator creates each worktree itself, from the integration branch's current commit (never `isolation: worktree`, which starts from `main`):
   ```
   git worktree add -b feature/<feature>-<track> .claude/worktrees/<feature>-<track> feature/<feature>
   cp src/server/.env .claude/worktrees/<feature>-<track>/src/server/.env
   cp ops/.env .claude/worktrees/<feature>-<track>/ops/.env   # if needed
   cp CLAUDE.md .claude/worktrees/<feature>-<track>/
   ```
   The brief names the worktree path and the base commit; the agent checks `git log -1` first.
5. **Merge** each track into the integration branch as it returns: check its base (`git merge-base --is-ancestor <base> <branch>`), merge, **re-run all tests yourself** (report counts are claims), resolve conflicts.
6. **Review and test, in parallel**, on the integrated branch: the spec reviewer compares code against the parent spec and sub-specs (scope, every acceptance criterion, out-of-scope list, edge cases); the security and bug tester attacks the API and the client logic and writes failing tests for what it finds.
7. **Fix.** One fixer gets both reports (deduplicated by the orchestrator, false positives dropped with a reason). Back to 5 for its branch. One fix round, then a second review only of what changed; anything left goes to the report for Mihail.
8. **Integrate**: all tests, client build (`pnpm build`), a live run of the server on spare ports against its own database, and a rendered check of the screens in offscreen WebKit (see memory note on checking the PC app). Spec catch-up: choices the tracks made go into the spec.
9. **Merge into `main` locally** when everything is green. **Never push, never deploy, never touch the Pi or the phone**: that's the device check with Mihail. The report says which paths were not checked (real Pi, Android webview, real Tauri shell).
10. **Log** the run in [[orchestration-log]]: what was handed out, what came back, what went wrong, what changed in the process.

## Several features in one run
- Analysts of different features can run at once; they only write docs.
- Contracts and tracks of two features that share real code (shared screens, shared logic) don't overlap in time: the second feature's contract starts from `main` after the first is merged there. Features that only share one-line wiring (a route, a nav entry, a router include) can be built side by side; the orchestrator resolves those conflicts at merge.
- The orchestrator merges features into `main` one at a time, re-running every test after each.

## Rules every brief carries
- Base check first: `git log -1 --format=%H` must equal the commit in the brief; stop if not.
- The parent spec is edited only by the analyst, the contract (facts from the code) and the orchestrator at merge; tracks report spec problems instead.
- Own files only; the forbidden list is explicit (specs, `schema.ts`, migrations unless P0, other tracks' files).
- No new packages unless the sub-spec names them; any install is logged in `wiki/installed.md` and pinned in [[TECH]].
- Own `TEST_DATABASE`, own ports, and its own scratch subfolder (the session scratchpad is shared by every agent).
- What must keep working when things fail (database down, server unreachable, offline phone).
- App-wide UX rules, not only the feature's: Back button and history (`replace`, not `push`, for focus/selection changes), phone layout under 700 px, errors shown, never swallowed; no change is silently lost.
- Error handling: every server call has a failure path the user sees; server routes return clear 4xx with a message, never 500 for bad input; tests cover the failure paths.
- Small commits with the attribution lines; no merge, no push.
- Stop and report instead of deciding when the spec is wrong or silent on something that matters.
- Report: under 300 words, fixed fields, including **Unsure**, **Choices the spec didn't settle**, and **What in this brief was missing or unclear**.

## When a run is interrupted
The run file (`docs/orchestration/run-YYYY-MM-DD.md`) holds the status checklist. The orchestrator ticks it after every step. During the run it stays an uncommitted file in the main checkout (so it never conflicts with merges), and it's committed on a `docs/…` branch at the end. A resumed session reads it, then `git branch`, `git worktree list`, and each track branch's `git log`, and continues from the first unchecked step. A track whose agent died is re-briefed from its last commit, not restarted.

**Usage limits** (learned 2026-12-23): an agent stopped by a usage limit keeps its uncommitted work in its worktree and its context. After the reset, resume it with `SendMessage` naming what's committed, what's uncommitted (`git status`), and any processes it left running; don't start a new agent. The resume timer and watchdog prompts should say: "if the last failure was a usage limit, do nothing before its reset time". Six agents at once use up the 5-hour budget quickly: plan the run's parallelism against the budget, not only the clock, and prefer finishing one feature (fix round, live check, merge) before starting the next feature's tracks.

## Related
[[orchestration-log]] · [[CLAUDE]] · [[2026-10-20-git-workflow]] · [[TECH]] · [[tasks]]
