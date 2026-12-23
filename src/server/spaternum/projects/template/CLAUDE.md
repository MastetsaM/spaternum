---
tags:
  - project
---

# {{PROJECT_NAME}}

{{DESCRIPTION}}

Created {{DATE}}.

---

## Shared
Who Mihail is, his goals, and the rules for every project:
@../../ai/shared.md

---

## Workspaces
- `/planning` — Specs, architecture, decisions
- `/src` — Application code
- `/docs` — Documentation
- `/ops` — Deployment and operations

---

## Routing
| Task | Go to | Read |
|------|-------|------|
| Spec a feature | `/planning` | [[CONTEXT]] |
| Write code | `/src` | [[CONTEXT]] |
| Write docs | `/docs` | [[CONTEXT]] |
| Deploy or debug | `/ops` | [[CONTEXT]] |

---

## Project rules
Rules for this project only; the shared ones are in `shared.md` above.
- (none yet)

---

## Planning Artifacts

### `create base`
When starting the project from scratch:
1. Ask for the following if not already provided:
   - What they're building and why
   - Their current folder structure or workflow, if relevant
   - Any repos or products that do something similar
2. Once you have enough to work from, create:
   - `planning/PRD.md` — product requirements: what/why, target user, tech stack recommendation with rationale, features to cut, phases (early = get something working, late = polish)
   - `planning/TECH.md` — technical reference: framework/language choice with reasoning, package list with pinned versions and purpose, architecture overview, key implementation patterns, dev setup commands, what not to use and why
3. Ask all open questions in one message; don't fill gaps with defaults.

### `create spec [feature-name]`
Create `planning/specs/[feature-name]_spec.md`. Include:
- What this feature does and why it exists
- Inputs and outputs (data, events, UI triggers)
- Acceptance criteria (done when…)
- Edge cases and failure modes
- What's explicitly out of scope
- Any open questions before implementation

### `create decision [title]`
Create `planning/decisions/YYYY-MM-DD-[title].md` (use today's date). Include:
- The decision made
- Why (forces that drove it)
- Alternatives considered and why they were rejected
- Consequences (what this makes easier or harder)

### `create risks`
Create or update `planning/risks/risks.md`. For each risk include:
- Description
- Likelihood (low / medium / high)
- Impact (low / medium / high)
- Mitigation or workaround

### `create tasks`
Tasks live on the project's board in Spaternum, not in a file. Use the `spaternum` MCP tools: `list_cards` to see them, `create_card` (in Backlog unless asked otherwise), `move_card`, `set_blocked`, `add_comment`. Group them with features (`list_features`, `create_feature`, `set_feature`); a feature can point at its spec. If the tools aren't available, say so instead of writing `tasks.md`.

---

## Naming conventions
- Specs: `feature-name_spec.md`
- Decision records: `YYYY-MM-DD-decision-title.md`
- Tests: `feature-name_test.*`

## Related
[[shared]] · [[CONTEXT]] · [[portfolio]]
