# Spec — AI menu

## What and why
A section like Claude desktop. It's where Mihail talks to his **main chat**, which isn't tied to any project, and where he looks after the **agents and skills** every chat can use. It's the first step of the AI menu idea in [[tasks]] (Ideas). The orchestrator hierarchy and the map come later.

It's built on what Projects already has. The AI library is the `ai/` git repo on the server (`files/ai/`, [[2026-11-26-server-file-layout]]), and the AI page treats it like a **special project**. It reuses the project page: chat tabs, file tree, reader, editing with one commit per save, file tabs and live updates ([[projects_spec]]). Most of the work is wiring, not new screens (Mihail, 2026-12-22).

## Where
A new section in the rail (PC) and the bottom bar (phone), after Projects: Home, Tools, Clients, Projects, **AI**.

## The AI page
- **Same layout as a project page.** The main area has tabs: **Files**, then one per running main chat, then **+ New chat**, with **Open in a window** and **End chat** on the right. The tool panel shows the `ai/` file tree. No status, client, archive, and no ← back to the grid in the header.
- **Files:** everything in `ai/`: `shared.md`, `agents/`, `skills/`, `installed.md`, `about-me/`. They open, edit and save exactly as project files do, on the PC and the phone. Each save is a commit on the server.
- **Main chats, PC:** Claude Code started in the PC's `ai/` clone (`~/Documents/Spaternum/ai/`) in tmux, shown in the app with xterm.js, the same as a project chat. There can be several. **+ New chat** starts another one, and **End chat** ends the open one after a confirm. Remote Control names: "AI", "AI 2", …
- **Main chats, phone:** the same icon row as a project page. One icon per main chat running on the PC opens that chat's Remote Control session in the Claude app, and **+** asks the PC for a new main chat. It updates live, like project chats.
- **Live:** a save from any device, or a push from the PC to `ai/`, reloads open copies, the same as project files (the project watcher also watches `ai/`).

## Agents and skills
- **Format:** Claude Code's own (decided 2026-11-26). An agent is one markdown file in `agents/<name>.md` with a frontmatter block (name, description, tools, model) followed by its instructions. A skill is a folder `skills/<name>/` with a `SKILL.md`.
- **New agent / New skill:** two buttons above the tree. Each asks for a name, creates the file from a template with the frontmatter filled with placeholders, commits it, and opens it in the text box. Names are lowercase letters, digits and `-`. A name that's already taken is refused with the reason. The full form (fields for name, description, tools, model) comes later (Mihail, 2026-12-22).
- **Available in every chat:** after each pull of `ai/`, the PC app links each agent file into `~/.claude/agents/` and each skill folder into `~/.claude/skills/`, **one link per item**. Those folders may hold Mihail's own agents and skills (`~/.claude/skills/` already does), so the app never replaces the folder and never touches anything it didn't link. A link whose target is gone is removed. If a real file of the same name already exists, it's left alone and the app says so. This means every chat on the PC can use every agent and skill. There is no per-project picking for now (Mihail, 2026-12-22).
- **Skills with scripts** run only on the PC (where the chats are). The phone can still edit them.

## Inputs and outputs
- **Input:** opening the AI section; reading and editing `ai/` files; New agent / New skill; starting, ending and opening main chats (PC); opening one through Remote Control or asking for a new one (phone).
- **Output:** files committed in the server's `ai/` repo; main chats in tmux on the PC; links in `~/.claude/agents/` and `~/.claude/skills/`.
- **API:** the same calls as a project's tree, file, save and chats, for the `ai/` repo, plus creating an agent or skill. The exact routes, the chat report's shape for main chats (a project could be called `ai`, so the repo can't just be a folder name), and the tmux session names are fixed in the P0 contract before building.
- **Depends on:** Projects (page, chat, reader, live updates), and the Pi's `ai/` repo already set up (done 2026-12-11).
- **Connectivity:** online only, like Projects.

## Acceptance criteria (done when…)
1. The AI section appears in the rail and bottom bar and opens the AI page.
2. The `ai/` tree shows in the tool panel; files open, edit and save on the PC and the phone, each save a commit; an open copy reloads when the file changes elsewhere.
3. On the PC, + New chat starts a main chat in the `ai/` clone, shown in an app tab; several can run; End chat ends one; Open in a window shows it in alacritty.
4. On the phone, each running main chat has an icon that opens its Remote Control session; + starts one on the PC; the row updates without leaving the page.
5. New agent / New skill create a correctly shaped file from the template, commit it and open it; a taken or badly formed name is refused with the reason.
6. After a pull, every agent and skill in `ai/` is usable in any Claude Code chat on the PC (seen in `/agents` and the skill list). Nothing in `~/.claude/` that the app didn't link is changed.
7. Main chats and project chats don't mix: a project page never shows a main chat, and the AI page never shows a project chat.
8. Server and client tests for the new routes and rules pass.

## Edge cases and failure modes
- The PC app is off → the phone's + is off and the page says so (same as projects).
- An `ai/` clone with uncommitted or unpushed changes → not pulled. The links stay as they were and the app says why.
- An agent file with broken frontmatter → saved as written (the text box doesn't check). Claude Code may then skip that agent. A check comes with the form later.
- A name clash in `~/.claude/` with a file the app didn't make → left alone, reported.
- `ai/` holds personal files (`shared.md`, `about-me/`). They're shown only through the token-protected API over Tailscale, like everything else, and never go into the public repo.

## Out of scope
- The orchestrator hierarchy: the main chat asking project chats, `STATUS.md`, forking ([[tasks]], Ideas).
- The map, both the allowed and live layers.
- Per-project agent picking (the checklist on the project page). It comes back when there are enough agents to need it.
- The form for agents and skills. Asking a chat to write them works already, since it just writes the files.
- Deleting or renaming agents and skills from the app. Use a chat or git for now.
- Running skills on the phone.

## Open questions
None for the design (Mihail followed the recommendations, 2026-12-22). The routes and names are left to the P0 contract.

## Build plan
Split on 2026-12-23 into four sub-specs in `planning/specs/ai-menu/`. The P0 contract fixes the routes and names: the library is **not** a project row but its own routes, `/api/ai/...`; it is `"ai"` in the API, live events and client keys (project ids are UUIDs), and `_ai` on the PC, so its tmux sessions are `spaternum-_ai`, `spaternum-_ai_2`, … (a project folder never has `_`). Main chats travel in the PC's existing chat report as a separate `main` list. The project page's reader, chat row, chat tabs and tree are reused as they are, given `projectId = "ai"` and `folder = "_ai"`.

| Order | Sub-spec | Branch | Builds | Criteria |
|---|---|---|---|---|
| 1 | [[ai-menu/00-contract_spec]] | `feature/ai-menu-contract` | Names, API shapes with stubs, `ai_sync` stub, route and rail entry, empty AI screen, the small changes that make the project pieces reusable | 1 (rail, route), 8 (contract tests) |
| 2a | [[ai-menu/01-server_spec]] | `feature/ai-menu-server` | `/api/ai` files, New agent / New skill, main chats, the watcher on `ai/` | 2 (server), 4 (server), 5 (server), 7, 8 |
| 2b | [[ai-menu/02-pc_spec]] | `feature/ai-menu-pc` | `_ai` → the `ai/` clone for chats; pull when clean; one link per agent and skill in `~/.claude/` | 3, 6, 7 (links), 8 |
| 2c | [[ai-menu/03-client_spec]] | `feature/ai-menu-client` | The AI page, the two buttons, the link step's message, main chats in the report | 1, 2, 3 (page), 4, 5, 6 (message), 7, 8 |

- Every branch starts from `feature/ai-menu`. The contract runs alone; it is then **rebased on `main` once agile-dashboard is merged** (agile-dashboard changes `ProjectTabs`, `ProjectScreen`, `App.tsx`, `main.py`, `projects/__init__.py`, `files.py`), with the follow-up in its "After the rebase" step (the Board props become optional, so the AI page has no Board tab). 2a, 2b and 2c start from the merged contract, run in parallel and share no file. All merge back into `feature/ai-menu`, which merges into `main` when its tests pass.
- **Not built in this run:** nothing from the criteria. Not checkable by an agent: tmux and Remote Control really starting, `/agents` and the skill list in a real chat, the real `ai/` repo on the Pi and the real `~/.claude/` (criteria 3, 4 and 6 in full); each sub-spec lists the device check steps. Also not built (planned in [[projects_spec]], not part of this spec): linking `shared.md` into `~/.claude/rules/` and answering "Trust this folder?" ahead, so the first main chat started from the phone may wait on the PC for that question.
- **Open for Mihail:** when the PC pulls `ai/` (02/03: on opening the AI page, before a main chat starts, and on an `ai` files event while the page is open; not when a project chat starts); the name rule and the two templates (01); the new UI texts (03); a failed pull still refreshes the links (02).

## Related
[[ai-menu/00-contract_spec]] · [[ai-menu/01-server_spec]] · [[ai-menu/02-pc_spec]] · [[ai-menu/03-client_spec]] · [[projects_spec]] · [[agile-dashboard_spec]] · [[tasks]] · [[PRD]] · [[2026-11-26-server-file-layout]] · [[2026-10-20-ai-claude-code-now]] · [[2026-12-22-tasks-on-board-via-mcp]]
