# Tasks live on the board; Claude reaches them through MCP

Decided 2026-12-22 in conversation with Mihail.

## Decision
- A project's tasks live as **cards on its agile board**, in Postgres tables owned by the board module ([[agile-dashboard_spec]]). `planning/tasks/tasks.md` is retired for new work.
- Claude (the project's chat on the PC) reads and changes the board through an **MCP endpoint on the server** (`/mcp`), with **its own token** that the server limits to board actions. Each project's `.mcp.json` points at it.
- The questions Claude Code asks before using all this are answered ahead of time, not in each chat: details in [[projects_spec]] (Chat → "Claude Code's questions answered ahead").

## Why
- Since Projects, every project is a git repo whose chat keeps `tasks.md` up to date. A board with its own tables would be a second task list that drifts from the file.
- Durations, move history, comments and live updates are easy in a database and awkward in a markdown file.
- MCP gives Claude structured tools (list, move, comment…) instead of rewriting a file in a fixed format it may not keep to.
- It starts, limited to the board, the "Claude talking to the server directly" idea from [[tasks]] (Maybe): Claude's own token, limited actions, logged, switchable off.

## Alternatives considered
- **Board in Postgres, no Claude access** (the spec before today): two task lists to keep in step by hand; the board would mostly go unused.
- **The board is `tasks.md`** (the app parses and rewrites the file, one commit per move): one list and in git history, but needs a strict file format Claude must keep to, and durations and comments fit badly in a file.
- **Postgres plus a generated `tasks.md`** read back on change: two sources kept in step both ways; the most work and the most ways to break.

## Consequences
- Easier: one task list for Mihail and Claude; stats from the move history; the board updates live when Claude moves a card.
- Harder: tasks are no longer in git history (the move history and comments cover most of it); Claude reaches the board only from the PC over Tailscale (where chats run anyway); the template's `CLAUDE.md`, `shared.md` and the `create tasks` command change to use the board; existing projects need a one-time import of their open tasks.

## Related
[[agile-dashboard_spec]] · [[projects_spec]] · [[tasks]] · [[2026-10-20-auth-tailscale-api-token]] · [[2026-10-20-architecture-modular-monolith]]
