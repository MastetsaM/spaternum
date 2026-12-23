# Sub-spec 01 — Server: the `ai/` repo's routes, new agents and skills, main chats, live

Part of [[ai-menu_spec]] (sections "The AI page" → Files and Live, "Agents and skills" → New agent / New skill, "Main chats, phone"). Fills the `/api/ai` stubs fixed in [[ai-menu/00-contract_spec]] and makes the watcher and the chat report cover the library.

**Branch:** `feature/ai-menu-server`, from `feature/ai-menu` after the contract is merged (and rebased on `main`). Runs at the same time as 02 and 03; shares no file with them.

## Owned files
- `src/server/spaternum/projects/ai.py`: the route bodies (the contract's paths, models and status codes stay).
- `src/server/spaternum/projects/library.py` (new): the name rule and the two templates, pure functions, plus `create_item(root, kind, name) -> (path, version)` that writes and commits.
- `src/server/spaternum/projects/watcher.py`: the `ai/` repo checked each round.
- `src/server/spaternum/projects/routes.py`: only inside `report_chats`, `ask`-style state for main chats and the chats event for `main` (the project parts of the function behave as now).
- `src/server/tests/ai_test.py` (new), `src/server/tests/project_watcher_test.py` (add cases only).
- Its Results section in this file.

## Forbidden files
`projects/files.py`, `projects/models.py`, `projects/__init__.py`, `main.py`, `live.py`, `projects/data.py` (shapes and wiring are the contract's), everything under `src/client/`, `pyproject.toml`, `uv.lock`. No new packages. A shape that has to change: stop and report.

## Test setup
- `TEST_DATABASE=spaternum_test_ai_server`. API on port 8781 when a running server is needed.
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/ai-menu-server/`.
- Tests make their own `DATA_DIR` under `tmp_path` with an `ai/` repo: `git init --initial-branch=main`, `receive.denyCurrentBranch updateInstead`, a first commit with `shared.md`, `agents/`, `skills/x/SKILL.md`. Pushes are tested from a temporary clone. Never the Pi or Mihail's repos.

## What it builds
**Files** (`/api/ai/tree`, `/file` GET and PUT): the same as a project's, through `files.tree_at`, `read_at`, `write_at` on `files.ai_dir(data_dir)`. Same limits (4 MB edit, `X-Version`, `no-store`, `409` logged with both versions, a file git ignores saved but not committed). No database needed: these routes work with Postgres down (unlike projects, which look the row up first).

**New agent / New skill** (`POST /api/ai/agents`, `/skills`):
- Name rule: 1–64 characters, `a–z`, `0–9` and `-`, not starting or ending with `-`. Checked after trimming spaces. Refused with `422` and the reason "Use lowercase letters, digits and -, up to 64 characters, not starting or ending with -."
- Taken: an agent if `agents/<name>.md` exists; a skill if `skills/<name>` exists (file or folder). `409` "An agent named <name> already exists." / "A skill named <name> already exists."
- Creates `agents/` or `skills/<name>/` when missing, writes the template, `git add -- <path>`, commits "New agent <name>" / "New skill <name>" with the server's author. Answers `201 {path, version}`.
- If the commit fails, the file (and a folder it made) is removed and the answer is `500` "Couldn't commit the new file: <git's message>"; nothing half-made is left.
- Two creates of the same name at once: one lock per process around check-write-commit, so the second gets `409`.
- Agent template (placeholders the text box fills in):
  ```
  ---
  name: <name>
  description: Describe when Claude should use this agent.
  # tools: Read, Grep, Glob   (remove the # to limit its tools; left out, it can use every tool)
  model: inherit
  ---

  Write the agent's instructions here.
  ```
- Skill template:
  ```
  ---
  name: <name>
  description: Describe what this skill does and when to use it.
  ---

  # <name>

  Write the skill's instructions here.
  ```

**Main chats** (`GET /api/ai/chats`, `POST /api/ai/chats/new`, the report):
- `report_chats` keeps `main` as sent; a difference between the old and new `main` (a chat added, ended, or its `remote` changed) sends `chats_event("ai")` with the projects' events, in the same try, so with Postgres down the report still counts.
- `POST /api/ai/chats/new` sets `chat_reports["start_main"] = True`; the next report answers `start_main: true` and resets it.
- `GET /api/ai/chats` answers `main` ordered AI first, then by number (the same order rule as projects), with `reported_at`. A project's `GET /chats` never shows a main chat and this never shows a project chat (criterion 7).

**Watcher:** each round, after the projects, checks `ai_dir(data_dir)` under the key `"ai"` with the same `check_one`, so a save or a push sends `files_event("ai", paths)`. The key `"ai"` is never pruned as "archived meanwhile". A missing `ai/` is logged once (the existing per-key error memory) and doesn't stop the projects' checks.

## Acceptance criteria (each a test in `ai_test.py` unless noted)
1. Tree lists the library without `.git/`; a file reads with `X-Version`; a save commits `Edit <path>`; a stale `base` gets `409`; `../x` and `.git/config` get `400`; a missing file `404`; with no `ai/` folder every file route answers `404` with the contract's text.
2. Tree and file routes work while the database is down (pool closed in the test).
3. A new agent makes `agents/<name>.md` with the template, one commit "New agent <name>", answer `201` whose `version` matches a GET; the same for a skill (`skills/<name>/SKILL.md`, folder made).
4. Taken names (`409`) and bad names (`422`: empty, `A`, `a_b`, `-a`, `a-`, 65 characters, `../x`, `a/b`) are refused with the reasons above; nothing is written or committed.
5. A report with `main` then `GET /api/ai/chats` lists them in order; a project's `GET /chats` doesn't show them and `/api/ai/chats` doesn't show project chats.
6. `POST /api/ai/chats/new` makes the next report answer `start_main: true`, the one after `false`.
7. A change in `main` sends one `{"type":"chats","project":"ai"}`; an unchanged report sends none; with the database down the report still answers `200`.
8. Watcher (`project_watcher_test.py`): a commit in `ai/` (a save, and a push from a clone) sends `{"type":"files","project":"ai","paths":[…]}`; no `ai/` folder doesn't stop a project's event.
9. The whole server suite passes, projects and board tests included.

## Error and failure paths
- No `ai/` on the server: `404` with the text, the watcher logs once.
- Git errors on create: the new file and folder are removed and the answer is `500` with git's message. On save: the same as a project save (`write_at` unchanged), so a failed commit answers `500` and leaves the written file for the next commit.
- The `ai/` repo's working copy has changes not committed (someone edited on the Pi): a save or create commits only its own path, as projects do.
- Database down: file and create routes still work; only events are skipped (logged).

## Must keep working
Every projects route and test; the PC's report for project chats, with or without `main`; the watcher's project events.

## Edge cases
- `skills/<name>` exists as a file: taken.
- A name that differs only by spaces around it: trimmed, then checked.
- `agents/` missing in the repo: made.
- A huge `main` list: no limit beyond the request size; the PC sends what tmux has.

## Out of scope
Deleting or renaming agents and skills; checking frontmatter; the full form ([[ai-menu_spec]], Out of scope).

## Choices made overnight
- **Name rule** as above: Claude Code's own skill names are lowercase letters, digits and hyphens up to 64; no `-` at either end matches the project folder rule.
- **Templates** as above: `tools` left commented so a new agent isn't limited by a placeholder by mistake; `model: inherit` is Claude Code's "same as the chat".
- **Commit messages** "New agent <name>" / "New skill <name>", like "Edit <path>".
- **AI file routes need no database**, since there's no row to look up.

## Results
Built 2026-12-23 on `feature/ai-menu-server`. Server suite: 397 passed (296 before; 97 new in `ai_test.py`, 4 in `project_watcher_test.py`).
- Real: every `/api/ai` route body; `library.py` (name rule, templates, `create_item` under one lock that also covers the file route's saves); `start_main` asked once and answered once; one `chats` event for `ai` when `main` changes, in the same try as the projects' events; the watcher checks `ai/` under `"ai"` after the projects, never prunes it, logs a missing `ai/` once.
- Security tested: `..`, absolute paths, `.git/`, NUL bytes, over-long paths, symlinks out of the library or into `.git/` (read and save), names with `/`, `\`, `.`, NUL, a lone surrogate; `agents` or `skills` that is a link or a file is refused (`409` "… is not a folder.") so a create can't write outside the library.
- Choices the spec didn't settle: a failed commit on a save answers `500` "Couldn't commit the edit: <git's message>" (projects answer a bare 500); names are trimmed of all whitespace, not only spaces (since the fix round: JavaScript's whitespace, see below); over-long paths answer `404` (the OS says no such file), not `400`; a NUL in a saved file's *content* is saved as-is (it's file bytes, not a path); an agent and a skill may share a name.
- **Fix round (2026-12-23, `feature/ai-menu-sectest`):**
  - Paths: an empty path answers `400` "the path is empty"; a path the OS refuses while it's resolved answers `400` "unusable path: <reason>". Over-long paths and symlink loops resolve without error and the file isn't there, so they stay `404` (test `test_an_empty_path_is_400_and_paths_the_os_cannot_find_are_404`).
  - A save commits only the saved path (`git commit --only -- <path>`), and nothing when the file didn't change: anything else already staged (by hand on the Pi, or left by a failed save) stays staged. Shared with projects' saves.
  - `ai/` without its own `.git` is "not set up" (`404`): git would otherwise commit into a repo above `DATA_DIR`.
  - Main chat numbers have at most 4 digits (`MainSession`): a longer one gets the report refused (`422`) instead of making every `GET /api/ai/chats` a 500.
  - Names are trimmed exactly as the page's `trim()` trims (JavaScript's whitespace, `library.JS_WHITESPACE`), no longer with Python's `strip()`, which also removed control characters `\x1c`–`\x1f` and `\x85`: those are now refused, as on the page.
  - `POST /api/ai/chats/new` answers its own `MainChatAsked` (`{"status": "asked"}`), not `Archived`.


## Related
[[ai-menu_spec]] · [[ai-menu/00-contract_spec]] · [[ai-menu/02-pc_spec]] · [[ai-menu/03-client_spec]] · [[projects_spec]] · [[2026-11-26-server-file-layout]] · [[2026-12-03-project-git-over-ssh]]
