# Spec — Projects module

Agreed with Mihail, 2026-11-26.

## What and why
The Projects section: a grid of projects, and inside each one its files, a reader for `.md` and `.pdf`, and a chat for that project. Coding (PC only) comes later with the code editor module. Every new project starts from one template. A project can be linked to a client, picked under Status in the project page's right panel ([[clients_spec]], 2026-12-22).

It's the place where a project's planning, docs and AI chat live together — and, later, where the cross-module AI connects a project to its client and notes ([[PRD]]).

## Data
One table in the `projects` module:
```
projects
  id           uuid
  name         text
  description  text
  status       text        -- active | paused | live | done
  folder       text UNIQUE -- folder name under files/projects/, set at creation, never changed
  client_id    uuid NULL   -- empty until the Clients module exists; no foreign key ([[2026-10-20-architecture-modular-monolith]])
  created_at, updated_at   timestamptz
  archived_at  timestamptz NULL   -- NULL = not archived
```
- **Statuses:** active, paused, **live** (done, but still being added to), done. Archived is not a status but `archived_at`, like every other module, so a project keeps its last status when restored.
- **Folder name:** made from the name at creation — accents dropped, lower case, every run of characters other than `a–z` and `0–9` becomes one `-`, no `-` at either end (`"Kinodylo Whop!"` → `kinodylo-whop`, `"Tese Ação"` → `tese-acao`). A name that gives an empty folder name, or one already used by any project (archived included), is refused. Stored in `folder` because a rename doesn't move it (P0, 2026-12-11).
- **Files** live on the server, one folder per project, named after the project at creation (a later rename doesn't move it) ([[2026-11-26-project-files-on-server]]). The database holds the project row, not the files.
- **Each project folder is a git repo** on the server; the PC clones it and pushes/pulls (decided 2026-11-26). The phone reads the server's copy of the default branch.
- **PC ↔ server git: over SSH**, as a `git` user on the Pi that can only run git (`git-shell`), reachable over Tailscale only ([[2026-12-03-project-git-over-ssh]]).

## API (P0 contract, 2026-12-11)
All under `/api/projects`, token required, **online only** — no sync, the server creates the ids.

| Call | Does | Answers |
|---|---|---|
| `GET /api/projects` | non-archived projects, last updated first | `[Project]` |
| `POST /api/projects` `{name, description}` | creates the row, then the folder from the template | `201 Project`; `409` folder name empty or taken; `422` blank name |
| `POST /api/projects/import?name=&description=&kind=zip\|bundle` body = the raw zip or git bundle (≤ 1 GB) | creates the row, then the folder from the upload, as-is (see Import) | `201 Project`; `400` not a usable zip/bundle; `409` folder taken; `413` too big; `422` blank name or unknown kind |
| `GET /api/projects/{id}` | one project | `Project`; `404` unknown or archived |
| `PATCH /api/projects/{id}` `{name?, description?, status?}` | changes only the fields sent; `updated_at` = now | `Project`; `404`; `422` blank name or unknown status |
| `POST /api/projects/{id}/archive` | sets `archived_at` | `{status: "archived"}`; `404` unknown or already archived |
| `GET /api/projects/{id}/tree` | every file and folder, `.git/` left out, sorted by path; a name that isn't valid UTF-8 shows `?` for its bad characters and doesn't open until renamed (2026-12-25) | `[{path, kind}]`, `kind` = `file` or `folder`, `path` relative with `/`; `404` |
| `GET /api/projects/{id}/file?path=` | one file's raw bytes; `.md` as `text/markdown`, `.pdf` as `application/pdf`, others `application/octet-stream` | bytes; `404` no such file; `400` path outside the project folder |
| `PUT /api/projects/{id}/file?path=&base=` | an edited file's text; `base` is the `X-Version` header the file was read with (sha-256 of its bytes) | `{version}`, committed as `Edit <path>`; `409` changed since `base`; `404` no such file; `400` path outside the project |
| `PUT /api/projects/chats` | the PC's running chats: `{chats: [{folder, session, remote}], main: [{session, remote}]}`, replacing the last report; `main` (optional, default `[]`) holds the AI library's main chats, sessions `spaternum-_ai[_n]` ([[ai-menu_spec]]) | `{status: "reported", start: [{folder, name}], start_main: bool}`, the projects the phone asked a new chat for since the last report, with the name for the chat's Remote Control title; `start_main` true when the phone asked for a main chat (an older PC app ignores it); `422` a name or session id of the wrong shape, or a main chat in `chats` / a project chat in `main` |
| `GET /api/projects/{id}/chats` | this project's chats from the last report, Chat 1 first | `{reported_at, chats: [{session, remote}]}`; `404` no such project |
| `POST /api/projects/{id}/chats/new` | the phone asks the PC for a new chat in this project | `{status: "asked"}`; `404` no such project |

`Project` = `{id, name, description, status, folder, client_id, created_at, updated_at}`.

Restore goes through the Archive page: the archive module lists archived projects as type **`project`** (`items` = 0) and restores them with `POST /api/archive/projects/{id}/restore` ([[archive_spec]]).

Who builds what: rows and archive in track A; folder creation, tree and file in track B (P0 ships them as stubs: creation does nothing on disk, tree answers `[]`, file answers `404`).

## Grid
- One card per non-archived project: name, status, client (blank for now), last updated.
- Click → the project page.
- **New project** button → name + description → the server creates the row and the folder from the template.

## Import (Mihail, 2026-12-18)
An **Import** next to **New project** makes a project from something that already exists:
- **Zip** (PC and phone): unpacked on the server and committed as one commit. A single top folder inside the zip is dropped; `.git/` folders are left out; files the project's own `.gitignore` lists are not imported.
- **Folder** (PC only, picked with the Tauri dialog plugin): if it's a **git repo**, its current branch comes with **its whole history** (the PC sends a git bundle of `HEAD`; on the server it becomes `main`). Files git ignores (e.g. `CLAUDE.md`, `.env`) don't come along and are copied by hand if needed. A repo with changes not committed is refused ("commit first"). A folder that isn't a git repo is sent as one commit, same as a zip.
- **As-is:** no template files are added. The name (prefilled from the folder or zip name) and the description are asked as for a new project; the folder name follows the same rule.
- **Several at once** (Mihail, 2026-12-18): picking several zips or folders makes **one project each**, one row per pick (name and description each), imported one after another. With one pick the app opens the new project; with several it goes back to the grid and keeps only the rows that failed, each with its reason, to fix and retry.
- Nothing half-made is kept: if the upload can't be used, neither the row nor the folder stay.
- The original folder on the PC is not touched. Working on it afterwards happens in the Projects clone (`Open chat` clones it).

## Project page
- **Folder tree** of the project's files (tool panel on the PC, drawer on the phone — same pattern as Notes folders).
- **Reader:** `.md` rendered (**react-markdown**, with **remark-gfm** for tables), `.pdf` shown inline (**pdf.js** — Android's webview can't show PDFs by itself). Both libraries approved by Mihail, 2026-12-03. **Every other file opens too** (Mihail, 2026-12-21): pictures, sound and video as the webview plays them (by extension), and any other file **as plain text with line numbers if it is text**, decided by its content (no NUL byte in the first 8 KB, as git decides), so code in any language, config files and files without an extension all open; no syntax colors, no new library. Only the first 2 MB of a text file is shown. A file that isn't text (zip, `.docx`, `.exe`…) says it can't be shown here. Every file in the tree is clickable, since what opens is only known once it's read.
- **Several files open** (Mihail, 2026-12-22): each file opened gets **its own tab** with its name and an ×, after the Files tab (the project's files). On the PC they sit in the tab row with the chats; on the phone in a row of their own under the chat icons. The address (`?file=`) is the one shown; the open tabs are kept per project while the app runs. Closing the shown tab shows the one to its right, else to its left, else the project's files. Two open files with the same name show their folder too. **PC only — side by side, as in code editors** (Mihail, 2026-12-22): the **side by side** button (with two or more files open) splits the main area in two, **each side with its own tab row**; the shown file moves to the new right side. A file opened from the tree opens on the side last clicked. Each tab has a **move to the other side** button. Closing a side's last tab, or the button again, goes back to one side with every tab in one row. A file is open on one side at a time. The address (`?file=`) is the file shown on the side last clicked; clicking a side replaces the address rather than adding to the history, so Back doesn't step through clicks. When split, the Files icon and the chats stay in the top row and each side has its own row of file tabs; the files list shows on the left side. With one side, the move button shows only when two or more files are open.
- **Editing** (Mihail, 2026-12-22): markdown and text files have an **Edit** (pencil) button, on PC and phone. It turns the file into a plain text box, as in nano: no syntax checks, no colors. **Save** (✓) sends it to the server, which writes it into the project and commits it (`Edit <path>`). The PC's clone gets it on its next pull. **Everyone sees the same version** (Mihail, 2026-12-22; see Live updates): when a file changes on the server (a save from any device, or a push from the PC), every device showing it reloads it at once. One being edited keeps the text box and shows one line, "Changed on another device. ✓ saves yours over it, ✗ drops yours and shows the new version", and the usual ✓ (Save) and ✗ (Cancel) do just that; no extra buttons (Mihail, 2026-12-22: "Load it / Keep mine" wasn't clear). A save that meets a newer version (the event not yet in) shows the same line. **✎ Edit** starts from the server's latest version, read when it's pressed. The event from a device's own save doesn't show the line (the version is compared first). The file is checked again when the app comes back to the front. Files are read with `Cache-Control: no-store`, never from a cached copy. A refused save is checked before showing the line: the file is read fresh, and if it is still the text the edit started from, only this device's version was stale (on 2026-12-22 every save from one device was refused this way) and the save goes through against the fresh version. The server logs both versions when it refuses a save. An unsaved edit survives its tab moving to the other side and the area splitting or joining (kept in memory while the app runs, with the version it started from). Before 2026-12-22 an open file kept the version it was read with, so after any other save every save from it was refused and Cancel didn't reload. Only existing files, up to 4 MB. A text file shown cut at 2 MB doesn't edit. A file using Windows line ends keeps them. A file git ignores is saved but not committed.
- **Chat:** see below.
- **Header:** ← (back to the grid) and the project's name (Mihail, 2026-12-17, during the device check).
- **Status** is changed in the tool panel, above the files (Mihail, 2026-12-17).

## Chat
- **Runs on the PC:** Claude Code started in the project's working copy, so it sees the project's files and `CLAUDE.md`. Each chat is a **tmux** session (`spaternum-<folder>` first, then `spaternum-<folder>_2` and on), shown **in the app** (xterm.js): the project page's main area has tabs, **Files** (the reader) and one per running chat. **+ New chat** starts another chat beside the others (it never ends one); **End chat** ends the open one, after a confirm (its conversation stays in Claude Code's `/resume`); **Open in a window** also shows it in a terminal window (alacritty) outside the app. The tab row is icons only: Files, the chats (numbered once there are several) and New chat on the left, Open in a window and End chat (X) on the right. In **Files**, the main area lists the project's folders and files; each open file has a tab of its own (see Several files open). There the window icon opens the folder the file is in, in the PC's file manager (the project's folder when no file is open). Leaving the page or reloading the app only detaches: the chats keep running and the tabs attach again (Mihail, 2026-12-18; before, the chat opened only in a terminal window). The PC keeps clones in `~/Documents/Spaternum/projects/<folder>/` and the AI library in `~/Documents/Spaternum/ai/`, cloned from `git@<server host>:…` on first open and pulled when clean.
- **Phone = remote:** the phone reaches the PC's session through **Claude Code's own Remote Control** (decided 2026-11-26), in the Claude app. The phone's project page has **the same icon row as the PC** (Mihail, 2026-12-22): one chat icon per chat running on the PC (numbered once there are several), each opening **that chat's own session** in the Claude app (`https://claude.ai/code/session_…`), then **+ New chat**, and Refresh at the right. **+** asks the PC to start a chat in the project's clone (cloning it if needed), in the background with Remote Control on; the phone waits for it to appear (about 10–20 s) and opens it. **The icon row updates by itself** (Mihail, 2026-12-22; see Live updates): when the PC's report changes a project's chats, the server says so on the event stream; the page also reads the chats again when the app comes back to the front (e.g. back from the Claude app). No leaving the project to see a new chat. As a backstop for a missed event, the phone also reads the chats every 10 s while in front. A chat ended on the PC leaves the phone's row within about 10 s (the PC's next report); Mihail accepted that delay (2026-12-22). **On the PC** the chat tabs follow tmux, asked every 3 s while in front, so a chat started from the phone or ended in a terminal window appears or goes without leaving the project (Mihail, 2026-12-22). If the PC app hasn't reported for over a minute, + is off and the page says the PC app is off. Works only while the PC is on. A project's **first chat** on the PC stops at Claude Code's "Trust this folder?" question, so one started from the phone never connects; the phone gives up after a minute and says so. Answer it once on the PC. (Planned, 2026-12-22: answered ahead, see below.)
- **Claude Code's questions answered ahead** (planned, Mihail 2026-12-22; not built yet). Today a project's first chat asks up to three questions in the terminal. Each is handled once, not per chat:
  - **The board's MCP server** ([[agile-dashboard_spec]]): `enabledMcpjsonServers: ["spaternum"]` in the PC's user settings (`~/.claude/settings.json`), a documented setting; set once, covers every project.
  - **"Trust this folder?"**: no setting skips it. The PC app marks the clone as trusted right after cloning, by setting `projects["<clone path>"].hasTrustDialogAccepted: true` in `~/.claude.json` (the docs show this hand edit). Claude Code rewrites that file while it runs, so the app writes it only when no Claude chat is open, and otherwise at the next clone or start of the app. If an update changes the file's format, the worst case is that the question comes back. Safe enough because the repos come only from Mihail's own server, which only he can push to.
  - **"Allow the external import?"** (`shared.md`): no setting either, so the import goes away. The shared rules load at user level, which Claude Code reads without asking: the PC app links `~/.claude/rules/spaternum-shared.md` to `~/Documents/Spaternum/ai/shared.md`, and the template's `CLAUDE.md` drops `@../../ai/shared.md`. They then load in every Claude Code chat on the PC, not only project chats (wanted). Untested whether a linked file in `rules/` loads; check first, else copy the file on each pull of `ai/`.
  - **How the phone knows the sessions:** the PC starts each chat with Remote Control on, **named after the project**, each word capitalized, with the chat's number from the second on ("Kinodylo Whop", "Kinodylo Whop 2"; Mihail, 2026-12-22): `claude --remote-control '<title>' --name '<title>'`. `--name` is what sets the title in the Claude app; `--remote-control`'s own name was replaced by a made-up one. A chat already running keeps the name it started with. Claude Code keeps a file per running process in `~/.claude/sessions/<pid>.json` naming its tmux pane and, once connected, its Remote Control session (`bridgeSessionId`). The PC app reads those files and reports its running chats to the server every 10 seconds while it runs (`PUT /api/projects/chats`); the phone reads `GET /api/projects/{id}/chats`. A new chat the phone asks for (`POST /api/projects/{id}/chats/new`) waits on the server until the PC's next report, whose answer lists the folders to start. The server keeps the last report in memory only. 
  - **Risk:** those files are Claude Code's own state, not a documented interface (read with Claude Code 2.1.354). If a Claude Code update changes them, no chat icons appear on the phone.
- **Later — our own remote keyboard:** because the chat runs in tmux, the PC app can later stream the terminal to the phone through the server and type what the phone sends (a terminal view on the phone, an on/off switch on the PC, Tailscale + token only). A separate step after Projects works ([[tasks]], Ideas).
- **Model behind a slot:** the UI talks to a "chat backend", not to Claude Code directly. Later the backend can be Mihail's own model on a proper server (not the Pi) without changing the UI ([[2026-10-20-ai-claude-code-now]]).

## Live updates (P0 contract, 2026-12-22)
Mihail asked for "pub/sub": once a file is saved, everybody has the same version. The server's existing event stream (`GET /api/events`, used for sync) carries two more kinds of event. A table event's data is still a bare table name; a live event's data is a JSON object:

| Event | When | Sent by |
|---|---|---|
| `{"type":"files","project":"<id>","paths":["docs/a.md"]}` | a project's files changed: a save in the app or a push from the PC | the **project watcher** |
| `{"type":"files","project":"<id>","all":true}` | the same, when over 50 paths changed (Postgres caps an event at 8000 bytes) | the project watcher |
| `{"type":"chats","project":"<id>"}` | the PC's report changed this project's running chats (one added, ended, or its Remote Control session appeared) | `PUT /api/projects/chats` |

- **Project watcher:** a background task in the server checks each active project's `HEAD` commit every 2 seconds by reading git's ref files (no `git` process per check). When it moves, it lists the paths changed between the two commits (`git diff --name-only`) and sends one files event. One mechanism covers both saves through the API and pushes over SSH, with no git hook to install and no change on the Pi. Mihail asked for both to notify (2026-12-22); a hook was the first idea, but the hook runs on the host outside the container and would need the API's port and token.
- **The PC's chat report needs no database:** only its chats event does; with Postgres down the report still counts and the event is skipped (logged).
- **Clients** (`src/sync/live.ts`): the stream hands JSON events to listeners (`onLive`) instead of the sync. When the stream reconnects, listeners get a `reconnect` event made by the client, since events may have been missed: an open file and the phone's chats are read again.
- Code: `spaternum/live.py` (event shapes, `notify`), `src/sync/live.ts` (parse, listen, `touchesFile`, `touchesChats`).

## Template
Based on `ClaudeNow/templates/project/`. Kept in this repo at `src/server/spaternum/projects/template/`, so it's versioned and ships in the server image; the server copies it into `files/templates/project/` on start, and from there into each new project (Mihail, 2026-12-11):
```
<project>/
  CLAUDE.md
  .mcp.json   the board's MCP server for Claude Code
  planning/   specs/ decisions/ risks/  + CONTEXT.md
  docs/       portfolio.md + CONTEXT.md
  src/        + CONTEXT.md
  ops/        + CONTEXT.md
```
Changes from the vault template:
- `{{PROJECT_NAME}}`, `{{DESCRIPTION}}`, `{{DATE}}` filled in on creation, and `{{FOLDER}}` (the project's folder) in `.mcp.json`.
- **Tasks live on the project's board**, not in a file (2026-12-23, [[02-mcp_spec]]): `.mcp.json` points Claude Code at the server's `/mcp` with the folder as `X-Spaternum-Project`; the address and Claude's token come from the PC's environment (`${SPATERNUM_URL}`, `${SPATERNUM_CLAUDE_TOKEN}`), never the file. `CLAUDE.md`'s `create tasks` and `planning/CONTEXT.md` say to use the `spaternum` MCP tools; the template no longer has `planning/tasks/tasks.md` (existing projects keep theirs).
- Vault paths replaced: the install log becomes `ai/installed.md`, the daily observations `ai/about-me/YYYY-MM-DD.md` (both next to `shared.md`, private); the knowledge wiki import is dropped (the wiki isn't on the server).
- Mihail's identity and goals, and the shared rules, move to **one shared file**, `ai/shared.md`, that every chat reads, instead of a copy in each project's `CONTEXT.md` and `CLAUDE.md`. Each `CLAUDE.md` keeps only the project's own rules, the workspaces and the planning commands, and imports the shared file with `@../../ai/shared.md` — so on the PC the `ai/` clone sits two folders above each project clone (e.g. `Spaternum/ai/` and `Spaternum/projects/<name>/`) ([[2026-11-26-server-file-layout]]). Planned (2026-12-22): the import is replaced by a user-level link, see Chat → "Claude Code's questions answered ahead".
- `shared.md` holds personal details, so it's **never in this public repo**: it lives only in the data folder (`files/ai/`).
- Empty `specs/` and `decisions/` keep a `.gitkeep`; `risks/risks.md` starts with a stub.
- `skills/` left out until the AI menu is specced.

## Archive
- Archiving a project sets `archived_at`. It disappears from the grid on every device, and **the PC deletes its clone**. The server keeps everything. (The phone keeps no copies: online only.)
- **Unpushed changes:** the PC never deletes a clone that has commits or changes not on the server; it warns "push first" and keeps the clone until they are pushed (Mihail, 2026-12-03). Archiving on the PC is refused until they're pushed; for a project archived on the phone, the PC's Projects grid deletes the clone next time it loads, or lists it as kept.
- It shows on the shared Archive page and restores from there: `projects` adds `list_archived` and `restore` ([[archive_spec]]).

## Device check (2026-12-22)
- Clients (make, link, archive, restore), editing, file tabs and side by side, + from the phone: checked by Mihail. The first round found every save refused, unclear wording, and the PC's chat tabs not updating; fixed (Live updates, Editing, Chat above). Second round: everything works as intended. Accepted: an ended chat's icon stays on the phone up to ~10 s.

## Acceptance criteria (done when…)
1. The grid shows every non-archived project with name, status, client (blank) and last updated, on PC and phone.
2. New project creates the row and the folder from the template, with placeholders filled in.
3. The project page shows the folder tree; `.md` opens rendered, `.pdf` opens inline, pictures, sound and video play, and any other text file opens as plain text, on PC and phone.
4. Status can be changed between the four values.
5. On the PC, a chat runs Claude Code in the project's folder inside tmux, in a tab of the project page; New chat adds another, End chat ends one, and an app reload keeps them running.
6. On the phone, the project page has an icon per chat running on the PC, each opening that chat's session in the Claude app through Remote Control, and + starts a new chat on the PC and opens it.
7. Archiving hides the project on every device and removes the PC's clone — unless it has unpushed changes, then it warns and keeps it; the server still has the files; restore from the Archive page brings it back.
8. `client_id` exists and is empty; nothing breaks without a Clients module.
9. Tests pass.
10. Import makes a project from a zip (PC and phone) or a folder (PC); a git folder keeps its history; nothing is added to it.

## Out of scope
- Code editor (Monaco, editing files) — its own module, PC only.
- Viewers for other file types.
- Own model as the chat backend — waits for the proper server.
- Our own phone ↔ PC remote keyboard — a later step.
- Linking clients (only the empty `client_id` now).
- Offline access to project files.
- Deleting a project for good.
- Moving the existing vault projects (ES, IASC, kinodylo-whop, Tese) in — later, once Projects is more complete; spaternum goes first, as the test drive of Import (Mihail, 2026-12-18).
- Import: other branches and tags of a git folder, folder import on the phone, `.tar`/`.7z`.
- AI menu, agents, skills, RAG, deep search — separate specs.

## Decided along the way (2026-11-26)
- **Online only** for the first version, like Archive: opening files needs the server.
- **Archive only, never delete** — like every module. Deleting for good, if ever needed, is done by hand or with a tool built for it later.
- Status name **live** (instead of "maintaining").

## Related
[[PRD]] · [[TECH]] · [[tasks]] · [[archive_spec]] · [[notes_spec]] · [[client-foundation_spec]] · [[2026-11-26-project-files-on-server]] · [[2026-12-03-project-git-over-ssh]] · [[2026-11-26-server-file-layout]] · [[2026-10-20-local-files-behind-interface]] · [[2026-10-21-local-files-location]] · [[2026-10-20-ai-claude-code-now]] · [[2026-10-20-architecture-modular-monolith]] · [[2026-12-22-tasks-on-board-via-mcp]]
