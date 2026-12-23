# Sub-spec 02 — PC (Tauri): main chats in the `ai/` clone, pulling it, linking agents and skills

Part of [[ai-menu_spec]] (sections "Main chats, PC" and "Agents and skills" → Available in every chat). Fills the Rust side fixed in [[ai-menu/00-contract_spec]]: the `_ai` folder key reaches the `ai/` clone, and `ai_sync` pulls it and links each agent and skill into `~/.claude/`.

**Branch:** `feature/ai-menu-pc`, from `feature/ai-menu` after the contract is merged (and rebased on `main`). Runs at the same time as 01 and 03; shares no file with them.

## Owned files
- `src/client/src-tauri/src/ai.rs`: `ai_sync` and the link rules, with their tests.
- `src/client/src-tauri/src/projects.rs`: only `check_session`, `prepare`, a new `chat_dir(folder)`, and guards in `project_remove_clone` / `project_prune_clones`; tests added at the bottom.
- `src/client/src-tauri/src/chats.rs`: only `link_from` (the folder it reads from a session name) and its tests.
- Its Results section in this file.

## Forbidden files
`lib.rs` (the contract registered the command), `Cargo.toml`, `Cargo.lock`, `capabilities/**`, everything under `src/client/src/` and `src/server/`. No new crates. If one must change, stop and report.

## Test setup
- `TEST_DATABASE=spaternum_test_ai_pc` (not used: no server here). Spare API port 8790 if a server is ever needed.
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/ai-menu-pc/`. Rust tests make their own temporary folders (a "server" repo, a clone, a fake `.claude/`) and remove them.
- **Never** run anything against the real `~/.claude`, `~/Documents/Spaternum/ai/`, Mihail's tmux sessions or the Pi. The link and sync functions take their folders as arguments; only the command reads `HOME`. Don't start the app's chats with real tmux; tmux and Remote Control are the device check.
- Checks: `cargo test` and `cargo clippy` in `src-tauri` (if clippy is installed; say so if not).

## What it builds
**The `_ai` key** (`projects.rs`):
- `chat_dir(folder)`: `_ai` → `~/Documents/Spaternum/ai/`; anything else → `clone_dir(folder)` as today. `clone_dir` itself doesn't change, so clone state, removing and pruning never see the library.
- `check_session` accepts folder `_ai` (`spaternum-_ai`, `spaternum-_ai_<n>`); every other check stays.
- `prepare(host, "_ai")`: runs the same steps as `ai_sync` (below) and answers the clone, or the clone error. `prepare` for a project is unchanged (it still clones `ai/` if missing, and doesn't pull it).
- `project_remove_clone("_ai")` and `project_prune_clones` refuse or skip `_ai` explicitly (defence: today `clone_dir` already refuses it, and must keep doing so).
- So `chat_list`, `chat_start`, `chat_attach`, `chat_end`, `project_open_chat` (alacritty) and `project_show_folder` work for main chats with no change of their own.

**Remote Control links** (`chats.rs`, `link_from`): the folder is the session name without `spaternum-` and without a final `_<digits>`; today it cuts at the last `_` whatever follows, which turns `spaternum-_ai` into `""`. After the fix `spaternum-_ai` and `spaternum-_ai_2` give `_ai`; project sessions give what they give today. The client (03) puts `_ai` links in the report's `main` list.

**`ai_sync(host)`** (`ai.rs`), and the same steps in `prepare(host, "_ai")`, one at a time (a lock, so the page and a chat start don't pull at once):
1. Clone `git@<host>:ai` into `~/Documents/Spaternum/ai/` if missing. Failure → `state: "missing"`, `error: "Couldn't get the AI library on this PC: <git's message>"`, nothing linked.
2. State as for projects (`clean` / `unpushed`). `unpushed` → no pull, no linking, `error: null`; the page explains (03).
3. `clean` → `git pull --ff-only`. If that fails (offline, diverged) → `pulled: false`, `error: "Couldn't pull the AI library: <message>"`, and go on to link what's there.
4. Link (below) into `~/.claude/agents/` and `~/.claude/skills/`.

**Linking** (`link_library(ai: &Path, claude: &Path) -> report`, pure apart from the files it's given):
- Agents: each regular file `ai/agents/<name>.md` (not hidden) → symlink `claude/agents/<name>.md` → the file's absolute path. Skills: each folder `ai/skills/<name>/` (not hidden) → symlink `claude/skills/<name>` → the folder's absolute path. Top level only.
- `claude/agents/` and `claude/skills/` are made if missing, never replaced. One that exists but isn't a folder → that kind is skipped with an error naming it.
- A symlink is **ours** when its target (as written) is inside `ai/agents/` or `ai/skills/`.
- For each item: already our link to it → kept (`linked`); our link to something else → replaced; a real file or folder, or someone else's symlink, of that name → left alone (`clashes`); nothing there → link made (`linked`).
- Then every link of ours whose target no longer exists, or isn't an item any more, is removed (`removed`). Nothing that isn't our link is ever changed, moved or removed.
- Names in the report as `agents/<name>.md` and `skills/<name>`, sorted.

## Acceptance criteria (tests in `ai.rs`, `projects.rs`, `chats.rs`)
1. Linking into an empty fake `.claude/` makes one link per agent and skill, pointing at the clone's files; running it again changes nothing.
2. A real file `agents/x.md` and a foreign symlink `skills/y` already in the fake `.claude/` are left byte-for-byte as they were and listed in `clashes`; a foreign broken symlink is left too.
3. An agent deleted from the clone: its link is removed and listed; a skill renamed: old link removed, new one made.
4. `.claude/skills` being a file: the agents are still linked, the error names `skills`.
5. Sync against a temporary "server" repo cloned by path: missing clone → cloned and linked; clean and behind → pulled (`pulled: true`) and new items linked; changes not committed, or a commit not pushed → not pulled, links unchanged, `state: "unpushed"`; a server that can't be reached → `error` set, nothing changed.
6. `check_session("_ai", …)` accepts `spaternum-_ai`, `spaternum-_ai_2`, refuses `spaternum-_ai_`, `spaternum-_ai-2`, `spaternum-ai`; project names as before. `clone_dir("_ai")` is still refused.
7. `link_from` gives folder `_ai` for `spaternum-_ai` and `spaternum-_ai_3`, and the same folders as before for project sessions.
8. `tmux_attach("spaternum-_ai", <ai dir>, "AI")` starts Claude Code in the `ai/` clone with `--remote-control 'AI' --name 'AI'`.
9. All existing Rust tests pass.

## Error and failure paths
- No SSH key or Tailscale down: clone or pull error in `error`; the AI page still reads and saves files through the server.
- `ai/` clone with unpushed work: never pulled or overwritten; links stay; Mihail is told (03).
- No tmux installed: `chat_list` already answers `[]`, `chat_attach` errors; same as projects.
- A link can't be made or removed (permissions): the line "Couldn't link <name>: <reason>" is added to `error` (several errors are joined with a new line), and the other items go on.
- `HOME` not set: error, nothing done.

## Must keep working
Project clones, their pull, archive removal and pruning; project chats, their tmux names and their Remote Control links; import.

## Edge cases
- An agent file named `.md` alone, or a hidden one: skipped.
- `ai/agents/` or `ai/skills/` missing in the clone: nothing to link for that kind; old links of ours removed.
- `~/.claude/agents` is itself a symlink to a folder (Mihail's dotfiles): used as the folder, not replaced.
- The same skill name in Mihail's own `~/.claude/skills/`: clash, his stays.

## Out of scope
- Linking `~/.claude/rules/spaternum-shared.md` and answering "Trust this folder?" ahead ([[projects_spec]], Chat → planned, not built).
- Pulling `ai/` when a project chat starts (project `prepare` stays as is).
- Per-project agent picking.

## Device check (Mihail's PC, exact steps)
1. Before: `ls -la ~/.claude/agents ~/.claude/skills` and keep the output.
2. Open the AI page on the PC. Then `ls -la` again: one link per agent and skill in `ai/`, pointing into `~/Documents/Spaternum/ai/`; everything from step 1 still there and unchanged.
3. In any project chat: `/agents` lists the library's agents; the skills list shows its skills (criterion 6).
4. + New chat on the AI page: `tmux ls` shows `spaternum-_ai`; the chat runs in `~/Documents/Spaternum/ai/` (`pwd` in it); Claude's Remote Control list shows "AI". The first one may stop at "Trust this folder?": answer it once.
5. Open in a window: alacritty attaches to the same chat. End chat: `tmux ls` no longer shows it.
6. Make a change in `~/Documents/Spaternum/ai/` without committing, open the AI page: the page says the clone wasn't pulled; links unchanged. Commit and push, open again: pulled.

## Choices made overnight
- **`clone_dir` stays strict; a new `chat_dir` knows `_ai`.** Making `clone_dir` accept `_ai` would let "remove clone" and "prune clones" reach the library.
- **Absolute symlinks**, and "ours" = target inside the clone's `agents/` or `skills/`: no list of what was linked to keep in sync, and nothing else can match.
- **A failed pull still links what's in the clone** (it's clean, so it's what the server had at the last pull); an unpushed clone links nothing new, as the parent spec says.
- **Top-level items only**; files in `skills/` that aren't folders, and hidden names, are skipped.

## Results
Built 2026-12-23 on `feature/ai-menu-pc`. `cargo test`: 23 passed (13 new); `cargo check` and `cargo clippy --all-targets`: no warnings.
- **Built:** `ai.rs` — `sync_at(source, ai, claude)` (clone → state → `pull --ff-only` → link, under one lock), `sync(host)` (the only place that reads `HOME` for `.claude`), `link_library(ai, claude)`, the `ai_sync` command. `projects.rs` — `AI = "_ai"`, `chat_dir`, `check_session` through `chat_dir`, `prepare(host, "_ai")` = `ai::sync` (missing clone → its error; failed pull → the clone still opens), `project_remove_clone("_ai")` refused, `project_prune_clones` skips `_ai`. `chats.rs` — `link_from` cuts only a final `_<digits>`.
- **Criteria:** 1–7 and 9 by tests; 8 by `a_main_chat_starts_in_the_library` (the command line only — starting real tmux is the device check).
- **Choices:** `check_host`, `git` and `state` in `projects.rs` made `pub(crate)` (visibility only) so `ai.rs` reuses them. A link whose target has `..` after `ai/agents/` is not ours. Items aren't followed through symlinks in the repo (a symlinked skill folder is skipped). An `ai/` folder without its own `.git`, or whose state can't be read → `state: "missing"` with the reason, nothing linked. A folder of items that can't be read skips that kind (no cleanup from an empty list). A link that can't be removed → "Couldn't remove the link <name>: <reason>" (the spec's "Couldn't link" is kept for making). A failed pull is the first line of `error`, link errors follow.
- **Unsure:** `git clone`/`pull` over SSH with no key loaded may wait on a prompt (as project clones do today); not changed here. *Fixed in the fix round, see below.*
- **Fix round (2026-12-23, `feature/ai-menu-sectest`):**
  - `ai_sync` is async: the step runs in `spawn_blocking`, off the window's main thread, still under the one `SYNC` lock. The page already ran it one at a time with at most one more run asked for (`AiScreen.tsx`, `runSync`), so live `ai` events during a run don't queue a pile.
  - The library's clone and pull (only those, not project clones) run with `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` and no stdin: a missing key or unknown host fails at once with ssh's message instead of waiting for an answer nobody sees.
  - An `agents/` or `skills/` folder in the clone that is itself a symlink links nothing: the error says "<kind> in the AI library is a link, not a folder", and links of ours under it are removed.
  - `link_from` skips sessions no chat can have (`spaternum-_ai_x`, `spaternum-Foo`, `spaternum-_`), by `projects::session_ok` (check_session's rule, without `HOME`).
  - A main chat starts in an `ai/` clone with changes not pushed (`state: "unpushed"`): `prepare(host, "_ai")` only refuses `missing` (`projects.rs`), so the chat opens on the clone as it is, not pulled and not relinked.
- **Device check:** the six steps above, unchanged.


## Related
[[ai-menu_spec]] · [[ai-menu/00-contract_spec]] · [[ai-menu/01-server_spec]] · [[ai-menu/03-client_spec]] · [[projects_spec]] · [[2026-12-03-project-git-over-ssh]] · [[2026-11-26-server-file-layout]]
