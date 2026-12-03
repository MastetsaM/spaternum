# Spec — Projects module

Agreed with Mihail, 2026-11-26.

## What and why
The Projects section: a grid of projects, and inside each one its files, a reader for `.md` and `.pdf`, and a chat for that project. Coding (PC only) comes later with the code editor module. Every new project starts from one template. A project can later be linked to a client.

It's the place where a project's planning, docs and AI chat live together — and, later, where the cross-module AI connects a project to its client and notes ([[PRD]]).

## Data
One table in the `projects` module:
```
projects
  id           uuid
  name         text
  description  text
  status       text        -- active | paused | live | done
  client_id    uuid NULL   -- empty until the Clients module exists; no foreign key ([[2026-10-20-architecture-modular-monolith]])
  created_at, updated_at   timestamptz
  archived_at  timestamptz NULL   -- NULL = not archived
```
- **Statuses:** active, paused, **live** (done, but still being added to), done. Archived is not a status but `archived_at`, like every other module, so a project keeps its last status when restored.
- **Files** live on the server, one folder per project, named after the project at creation (a later rename doesn't move it) ([[2026-11-26-project-files-on-server]]). The database holds the project row, not the files.
- **Each project folder is a git repo** on the server; the PC clones it and pushes/pulls (decided 2026-11-26). The phone reads the server's copy of the default branch.

## Grid
- One card per non-archived project: name, status, client (blank for now), last updated.
- Click → the project page.
- **New project** button → name + description → the server creates the row and the folder from the template.

## Project page
- **Folder tree** of the project's files (tool panel on the PC, drawer on the phone — same pattern as Notes folders).
- **Reader:** `.md` rendered, `.pdf` shown inline. Other files are listed but don't open.
- **Chat:** see below.
- **Status** can be changed from the page.

## Chat
- **Runs on the PC:** Claude Code started in the project's working copy, so it sees the project's files and `CLAUDE.md`.
- **Phone = remote:** the phone reaches the PC's session through **Claude Code's own Remote Control** (decided 2026-11-26). Works only while the PC is on. Our own relay through the server comes with the own-model backend, once the proper server exists — not urgent.
- **Model behind a slot:** the UI talks to a "chat backend", not to Claude Code directly. Later the backend can be Mihail's own model on a proper server (not the Pi) without changing the UI ([[2026-10-20-ai-claude-code-now]]).

## Template
Based on `ClaudeNow/templates/project/`, stored on the server, copied when a project is created:
```
<project>/
  CLAUDE.md
  planning/   specs/ decisions/ risks/ tasks/  + CONTEXT.md
  docs/       portfolio.md + CONTEXT.md
  src/        + CONTEXT.md
  ops/        + CONTEXT.md
```
Changes from the vault template:
- `{{PROJECT_NAME}}`, `{{DESCRIPTION}}`, `{{DATE}}` filled in on creation.
- Vault paths (`wiki/installed.md`, `wiki/about me/`, `@docs/knowledge-wiki.md`) replaced by their server equivalents.
- Mihail's identity and goals, and the shared rules, move to **one shared file**, `ai/shared.md`, that every chat reads, instead of a copy in each project's `CONTEXT.md` and `CLAUDE.md`. Each `CLAUDE.md` keeps only the project's own rules ([[2026-11-26-server-file-layout]]).
- `skills/` left out until the AI menu is specced.

## Archive
- Archiving a project sets `archived_at`. It disappears from the grid on every device, and **local copies of its files are deleted** from the PC and the phone. The server keeps everything.
- It shows on the shared Archive page and restores from there: `projects` adds `list_archived` and `restore` ([[archive_spec]]).

## Acceptance criteria (done when…)
1. The grid shows every non-archived project with name, status, client (blank) and last updated, on PC and phone.
2. New project creates the row and the folder from the template, with placeholders filled in.
3. The project page shows the folder tree; `.md` opens rendered, `.pdf` opens inline, on PC and phone.
4. Status can be changed between the four values.
5. On the PC, the chat opens Claude Code in the project's folder.
6. On the phone, the PC's chat session can be reached and used through Remote Control.
7. Archiving hides the project on every device and removes local file copies; the server still has the files; restore from the Archive page brings it back.
8. `client_id` exists and is empty; nothing breaks without a Clients module.
9. Tests pass.

## Out of scope
- Code editor (Monaco, editing files) — its own module, PC only.
- Editing files on the phone.
- Viewers for other file types.
- Own model as the chat backend, and our own phone ↔ PC chat relay — both wait for the proper server.
- Linking clients (only the empty `client_id` now).
- Offline access to project files.
- Deleting a project for good.
- Moving the existing vault projects (ES, IASC, kinodylo-whop, Tese, spaternum) in — later, once Projects is more complete.
- AI menu, agents, skills, RAG, deep search — separate specs.

## Decided along the way (2026-11-26)
- **Online only** for the first version, like Archive: opening files needs the server.
- **Archive only, never delete** — like every module. Deleting for good, if ever needed, is done by hand or with a tool built for it later.
- Status name **live** (instead of "maintaining").

## Related
[[PRD]] · [[TECH]] · [[tasks]] · [[archive_spec]] · [[notes_spec]] · [[client-foundation_spec]] · [[2026-11-26-project-files-on-server]] · [[2026-11-26-server-file-layout]] · [[2026-10-20-local-files-behind-interface]] · [[2026-10-21-local-files-location]] · [[2026-10-20-ai-claude-code-now]] · [[2026-10-20-architecture-modular-monolith]]
