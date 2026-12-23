# Open items after the overnight run (for the board)

Written 2026-12-23 after the overnight run ([[run-2026-12-22]]) and the same day's follow-ups. Each `###` below is one card for the **spaternum** project's board. The feature name goes in brackets and the column comes after it. A chat started from the app adds them with the `spaternum` MCP tools: create each feature if it's missing, then each card with its title, description and column. Once they're on the board, the board is where they live; this file stays as the record.

## Device check [Device check] — ready
### AI menu on the devices
Real `ai/` clone: Settings → AI shows the tree; the links appear in `~/.claude` (`/agents` lists them); a main chat starts in tmux and opens on the phone through Remote Control. Steps: `planning/specs/ai-menu/02-pc_spec.md`.
### Select several on the phone and PC
Phone: long-press selects, Back leaves selection, Archive / Move to several notes, Restore several on the Archive page. PC: the hover checkbox. Spec: `planning/specs/select-several_spec.md`.
### Money on the devices
Add an entry on the phone while offline; it syncs later. A USD entry gets its EUR value once the Pi fetches the ECB rates. Budgets and totals on the phone at 360 px.
### Notes sync still normal
The shared sync helper now replaces out-of-range timestamps with the server's time. Check that notes, recordings and calendar events still sync both ways as before.
### Archive and Settings on the phone
Bottom bar fits seven sections (Archive last); Tools ☰ drawer starts with Settings; the Settings page sections (Claude access, This device, Server).

## Decisions [Decisions] — backlog
### Remote images in board Markdown
Card descriptions load images from the internet. Claude can write descriptions over MCP, so a manipulated chat could leak data through an image address. Block remote images on the board, or keep it like the project reader?
### One Claude token or one per project
Project scoping comes from the `X-Spaternum-Project` header in each project's `.mcp.json`; a chat could edit its own file and reach another project's board (board only). Keep one token, or per-project tokens later?
### Confirm the sync timestamp correction
Money's fix: a pushed `created_at`/`updated_at` outside 2000-01-01 → now + 1 day is replaced by the server's time instead of refused (no device stuck, no edit lost). Applies to every synced table. Recorded in TECH (Offline).
### Confirm the UI text written overnight
Each sub-spec's "Choices made overnight" lists the new wording: `planning/specs/{select-several,agile-dashboard,ai-menu,money}/`. Also the "Open for Mihail" points at the end of each parent spec.

## Bugs found overnight [Fixes] — backlog
### Second live event of a burst arrives 9–22 s late
Seen in WebKit: after a folder change the second SSE event sometimes reached the client 9–22 s late. Could explain "sync feels late".
### Project chats: huge session number crashes the chat list
`projects/routes.py:174` has the same unbounded `int()` the AI menu fixed; also `prepare` clones `ai/` without BatchMode (can hang on an SSH prompt).
### Server takes over 60 s to stop with open live streams
uvicorn waits for `/api/events` connections on SIGTERM; a stopped server kept running the rates filler. Close the streams on shutdown.
### Flaky AI-menu server test
One test failed once in two full runs; likely the watcher's 2 s timing under load.
### Calendar store: unhandled getDb() rejection
`calendar/store.ts` has the same unhandled rejection fixed in Money's store.
### Money small UI fixes
Personal Totals shows "No entries in this range." under a Transfers line; the list footer wraps awkwardly at 360 px; with the server down the client page shows "Projects need the server", so the money box's own offline text never shows (03 criterion 4).

## Still to build [Next] — backlog
### Money part 2
CSV import (needs one sample export each from CGD, Revolut and N26), invoices, subscriptions and their calendar layer, yearly export, investments. Spec: [[money_spec]].
### Move tasks.md into the boards
Import each project's `planning/tasks/tasks.md` into its board, add `.mcp.json` to the other existing projects (spaternum has one since 2026-12-23), remove the `[[tasks]]` links from the template.
### Social media workspace
Spike on the three platforms' APIs first, with Mihail's accounts. Spec: [[social-media_spec]].
### ME workspace spec
Personal and ME are one workspace (Mihail, 2026-12-22); no spec yet.

## Housekeeping [Housekeeping] — backlog
### Remove the overnight worktrees and branches
`.claude/worktrees/` and the merged `feature/…` branches; drop the `spaternum_test_*` databases on the dev Postgres.
### Lint warnings already on main
`uvx ruff check src/server/spaternum` reports older warnings (import order and others); none from the new work.

## Related
[[run-2026-12-22]] · [[process]] · [[tasks]] · [[agile-dashboard_spec]] · [[settings_spec]]
