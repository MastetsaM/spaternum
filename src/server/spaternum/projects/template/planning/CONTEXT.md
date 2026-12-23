# CONTEXT — planning

What {{PROJECT_NAME}} is, why each choice was made, and what's next. Read this folder before writing code.

## What lives here
| Path | Purpose |
|---|---|
| `PRD.md` | What the project is, why, stack, phases, what's cut — start here (made by `create base`) |
| `TECH.md` | How it's built: patterns, package versions, dev setup, what not to use |
| `decisions/` | One record per decision: `YYYY-MM-DD-title.md` |
| `risks/risks.md` | Risks with likelihood, impact, mitigation |
| Tasks | On the project's board in Spaternum (MCP tools `list_cards` …) — check it first in a new session |
| `specs/` | One spec per feature: `feature-name_spec.md` |

## Conventions
- A new decision gets its own record; `PRD.md`/`TECH.md` link to it instead of repeating the reasoning.
- A spec is written and agreed before its feature is built.
- Commands for creating each artifact: see Planning Artifacts in the project `CLAUDE.md`.

## Related
[[CLAUDE]] · [[risks]]
