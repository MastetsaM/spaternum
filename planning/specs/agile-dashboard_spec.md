# Spec — Agile dashboard (phase 4)

## What and why
A kanban board for tracking work. Each project in the project manager module has its own board, and every card belongs to one project. The board is a tab on the project page, beside Files and the chats. The Projects section also has **All boards**, one view across every project (see below). It's the agile dashboard module from [[PRD]] phase 4. It's specced now but built after the project manager, because boards hang off projects.

Why a module and not an existing tool: the board's data lives on the same server as notes, voice notes and clients, so the later cross-module AI can connect a card to the notes and conversations about it.

**The board replaces `planning/tasks/tasks.md`** (Mihail, 2026-12-22): a project's tasks are its cards, and the project's Claude chat reads and changes them through MCP (see Claude access). One task list for Mihail and Claude ([[2026-12-22-tasks-on-board-via-mcp]]).

## Columns
Fixed, in this order (kept as they are, Mihail 2026-12-22):

| Column | Meaning |
|---|---|
| Backlog | Raw ideas, not looked at yet |
| Analysis | Being clarified or specced |
| Ready | Clear enough to start |
| In Progress | Being built |
| Review | Built, being tested — matches the "merge only when tests pass" rule in [[2026-10-20-git-workflow]] |
| Done | Finished |

**Blocked** is a flag on a card, not a column, with an optional reason shown on the card. A blocked card stays in its column so the board still shows where it is in the flow.

## Card fields (decided 2026-12-22)
- **Title** (required), **column**, **blocked** + reason, **due date** (optional).
- **Description:** Markdown, shown with the same reader as project files.
- **Feature** (optional): groups cards the way blocks did in `tasks.md` (e.g. "Notes with recordings"). Each project has its own list of features, each with a name and an optional spec file in the project (e.g. `planning/specs/notes_spec.md`), which opens in the project's reader. The board can be filtered by feature.
- No priority and no free labels (the feature covers grouping).

## Durations
Each card shows two times, in whole days (e.g. `1d`, `57d`; under a day shows `0d`):
- **Step:** how long it has been in its current column. Moving back to a column it was in before starts the step from zero.
- **Total:** how long since the card was created.
- **Done:** both times stop when the card reaches Done (and start again if it moves out).
- **History:** every move is stored with its time (card, from, to, when), so per-column stats can come later (e.g. "average days in Review"). The two numbers are worked out from it.

Shows at a glance which cards are stuck and how long work takes end to end.

## Order within a column
Automatic, no manual reordering:
1. Closest due date first; cards without a due date go below all dated ones.
2. Then longest total duration first, so old work surfaces.

A due date in the past shows in red.

## Moving cards
- Any column to any column — skipping is allowed (e.g. Backlog → In Progress).
- Desktop: drag and drop.
- Android: long-press, then drag (a plain drag would clash with scrolling the board).

## Comments
Each card has a list of comments, for taking notes on the topic as it moves along, oldest first, in Markdown. A comment can be edited after posting (it shows "edited"). Comments live in this module's own tables, not in the notes module.

## Archiving
Nothing is deleted — things are archived.
- **Cards:** an Archive button on the card. Archived cards leave the board but stay stored. Only Mihail archives, in the app; Claude can move a card to Done but has no archive tool (Mihail, 2026-12-22).
- **Projects:** a project is archived, never deleted; its board and cards are archived with it: they leave every board and the All boards view, and come back as they were when the project is restored (how: [[01-server_spec]]).
- Archived cards are viewed and restored on the app's **shared Archive page**, as type `card` — the module provides `list_archived(conn)` and `restore(conn, id)` and joins the archive module's list ([[archive_spec]], [[2026-10-20-architecture-modular-monolith]]).

## All boards (decided 2026-12-22)
A view in the Projects section with the same six columns and the cards of every non-archived project, each card showing its project's name. Filters: project, feature. Same card actions as on a project's board. Archived projects' cards don't show.

## Claude access (MCP) — decided 2026-12-22
- **Endpoint:** the server serves MCP at `/mcp` (official Python MCP library, inside the FastAPI app), reachable over Tailscale only, like the rest of the API.
- **Token:** Claude has **its own token**, separate from the app's. The server lets it do board actions only — no notes, files, projects or anything else; every action is logged; it can be switched off.
- **Per project:** the template adds a `.mcp.json` with a server named `spaternum`: the server's address and the project's folder, so a chat sees only its own project's board. The token is not in the file (the repos can be public): it comes from an environment variable on the PC through `.mcp.json`'s `${VAR}` expansion, which Claude Code supports in `url` and `headers`.
- **No approval prompt:** approved once in the PC's user settings — details in [[projects_spec]] (Chat → "Claude Code's questions answered ahead").
- **Tools:** list the board (optionally one column), read a card with its comments, create a card, move it, set/clear blocked (with a reason), set the due date, edit it, add a comment, list the project's features and create one, set a card's feature. No archiving.
- **Live:** a change made through MCP sends the same event on `/api/events` as one made in the app, so the board on screen updates.
- **Rules:** the template's `CLAUDE.md` and its `create tasks` command, and the shared `ai/shared.md`, say tasks live on the board, not in `tasks.md`. `shared.md` isn't part of the template: it lives only in the server's data folder (never in the repo), so it's changed by hand ([[02-mcp_spec]], steps for Mihail).

## Inputs and outputs
- **Input:** create, edit, move and archive cards; set or clear the blocked flag; set a due date; add comments — from the app, or from Claude through MCP.
- **Output:** one board per project and the All boards view, showing cards grouped by column; cards, features, moves and comments stored on the server in tables owned by this module.
- **Depends on:** the project manager module, for the list of projects. Reads project ids and names (names for All boards and the Archive page) only through that module's public functions (`get`, `list_projects`, `ids_by_folder`), never its tables ([[2026-10-20-architecture-modular-monolith]]).
- **Connectivity:** online-only, like Projects, Clients and Archive (notes and the calendar work offline) ([[2026-10-20-offline-latest-write-wins]]).

## Acceptance criteria (done when…)
1. Opening a project shows its board with the six columns in the order above.
2. A card can be created, edited, moved to any column and archived, on desktop and Android.
3. A card can be marked blocked and unblocked; blocked cards are visibly marked.
4. Every card shows its step and total duration in days, following the rules in Durations (under a day `0d`, step restarts on moving back, both stop at Done).
5. Cards in each column are ordered by due date (undated last), then longest total duration; overdue dates are red.
6. Comments can be added to a card, edited, and are shown on it in Markdown.
7. Archiving a project hides its board; nothing is deleted from the database.
8. Cards belong to exactly one project; one project's board never shows another's cards.
9. A change made on one device, or by Claude through MCP, shows on every other device's open board without a refresh (event on `/api/events`).
10. Tests for the module's API pass.
11. A project's Claude chat can list, create, move and comment on its own project's cards through MCP, without an approval prompt, and can't reach another project's board, archive anything, or reach anything outside the board.
12. Cards can be given a feature, and the board filters by it; a feature's spec opens in the reader.
13. All boards shows the cards of every non-archived project with the project's name, filtered by project and feature.

## Edge cases and failure modes
- Server unreachable → the board shows a clear error; no change is silently lost.
- Two devices edit the same card → latest write wins: the board is online only, so the server applies each change as it arrives, field by field, and sets `updated_at` ([[01-server_spec]]).
- Empty board → empty columns are still shown, so the flow is visible.
- Due date in the past → shown in red; nothing else changes.
- A feature's spec file no longer exists → the link shows greyed, the feature stays.

## Out of scope
- Custom, renamed or reordered columns.
- Manual ordering of cards within a column.
- Deleting cards or projects.
- Sprints, story points, burndown charts, WIP limits.
- Multiple users, assignees, permissions.
- Linking cards to the notes or voice notes modules (comments cover note-taking for now).
- AI features (come with the cross-module AI work), beyond the MCP tools above.

## Moving existing projects (Mihail, 2026-12-22)
When the board goes live: the open items of each project's `tasks.md` are imported as cards (one feature per block); the file stays where it is as a record, but nothing links to it any more — the `[[tasks]]` links in specs, decisions and `CLAUDE.md` files are removed, and the template no longer creates `planning/tasks/tasks.md`.

## Open questions
None left for the design (all answered 2026-12-22). Checked against the code and split into tracks on 2026-12-22: see Build plan. Choices made while splitting, for Mihail to confirm, are listed there.

## Related
[[PRD]] · [[TECH]] · [[tasks]] · [[2026-10-20-architecture-modular-monolith]] · [[2026-10-20-git-workflow]] · [[2026-12-22-tasks-on-board-via-mcp]] · [[projects_spec]]
