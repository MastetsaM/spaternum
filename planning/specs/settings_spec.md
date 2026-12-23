# Settings

## What and why
Settings is where the app's connection and this device's choices live. It used to hold only the server address and API token. Mihail asked (2026-12-23) for three things:
- The Claude token for the board's MCP ([[02-mcp_spec]]) is set **in Settings**, not by hand in `ops/.env`, `~/.bashrc` and `~/.config/environment.d`.
- Settings holds the other per-device choices.
- Settings is reachable from the bar, not only from Home.

## Claude access
- **The server keeps the token itself.** When `CLAUDE_TOKEN` isn't set in the environment, the server makes a random token (`secrets.token_hex(32)`) the first time it's asked for one. It keeps the token and the on/off switch in `DATA_DIR/claude-access.json` (file mode 600). Claude access starts **off**, so turning it on is one tap.
- **`CLAUDE_TOKEN` in `ops/.env` still wins.** When it's set, that token is used, access is on (as before: off when it equals `API_TOKEN`), and Settings shows "Set on the server (`CLAUDE_TOKEN` in `ops/.env`)". The switch and New token are disabled there.
- **API** (behind the API token, like all of `/api`):
  - `GET /api/claude` → `{on, token, from_env}`. `token` is `""` while access is off.
  - `PUT /api/claude` `{on: bool}` → the same shape. Turning it on makes the token if there isn't one.
  - `POST /api/claude/new-token` → the same shape, with a new token. Chats already open keep the old token and stop reaching the board until restarted. `409` when the token comes from the environment.
  - The token is never written to the log.
- **`/mcp`** checks access and the token on every request, so a switch or a new token applies at once, without a restart.
- **PC chats get the token by themselves.** The app tells its Rust side (`claude_env`) the server address and the token at start and whenever they change. Every tmux session the app starts (`tmux_attach`: project chats, AI main chats, "Open in a window") is created with `-e SPATERNUM_URL=<server address> -e SPATERNUM_CLAUDE_TOKEN=<token>`. With access off, nothing is passed. tmux applies `-e` only when it *creates* a session, so a running chat keeps what it started with.
- **Still by hand, once:** `"enabledMcpjsonServers": ["spaternum"]` in `~/.claude/settings.json` (Claude Code's approval, left in Mihail's hands). A `claude` started by hand in a terminal has no token, so only chats started from the app reach the board.

## The Settings page
Sections, in order:
1. **Connection** (unchanged): Server address, API token, Test connection, Save.
2. **Claude access** (once saved): switch "Let Claude chats use the boards". With access on, the PC shows "Chats started from this app get the token by themselves" and **Copy token** (for a chat started by hand). Both PC and phone show **New token**, with a one-line confirmation: "Open chats lose board access until restarted." Online only: with the server unreachable the section says "Claude access needs the server", with Retry.
3. **This device**: **Favorite tools** (a link to the Favorites page) and, on the PC only, **Reset panel widths**.
4. **Server** (read-only, online): the ECB rates, either "up to <day>, N entries waiting for a rate" or "unavailable: <error>". Uses the existing `/api/money/rates/status`.
5. **Local data** (unchanged).

## Where Settings opens
- **PC:** a gear at the bottom of the rail, above the connection dot. It's highlighted while Settings is open.
- **Phone:** **Settings** first in the ☰ drawer (the Tools side panel), above ★ Favorites. The bottom bar keeps its seven sections ([[ui-design_spec]]).
- The gear on Home stays on both. The first start and a rejected token still open Settings by themselves.

## Acceptance criteria
1. With `CLAUDE_TOKEN` unset, `GET /api/claude` answers `{on: false, token: "", from_env: false}` and `/mcp` answers 403. After `PUT {on: true}`, `/mcp` takes the new token (it gets past auth) and refuses the API token.
2. New token: the old token gets 401 and the new one works, with no restart. With the token from the environment: 409, and GET shows `from_env: true`.
3. The access file survives a restart. A broken or unreadable file means access off, a warning in the log, and a new file made on the next PUT. It never causes a 500.
4. The token is never in the log; `/api/claude` without the API token → 401; the Claude token on `/api/claude` → 401.
5. PC: a chat started after access is on has `SPATERNUM_CLAUDE_TOKEN` and `SPATERNUM_URL` in its environment (`tmux show-environment -t <session>`). With access off, neither is set. This is tested on the argument list `tmux_attach` builds.
6. Settings shows the sections above. The PC rail has the gear, and the phone's ☰ drawer starts with Settings.
7. Existing tests stay green; the MCP tests that set `claude_token` keep working (environment path).

## Edge cases
- The token comes back from the server, the app's own API: never in a URL, never logged in the client.
- The server address changed in Settings: the app sends the new one to Rust after Save (the page reloads anyway).
- The phone also fetches access state, to show the switch, but has no tmux, so `claude_env` is PC only (a no-op elsewhere).
- Two devices flip the switch: last write wins; each page shows what the server answered.

## Out of scope
- Writing `~/.claude/settings.json` from the app.
- Per-project tokens (open question in the morning report).
- App version display and a light/dark choice (later).
- Money defaults (later, when Money settles).

## Results (2026-12-23)
- Built on `feature/settings`: `spaternum/claude.py` (10 tests in `tests/claude_test.py`), `board/mcp.py` asks `claude.current()` per request, `/api/claude`; Rust `claude_env` + `tmux_attach` passing `-e` (test `a_chat_gets_claudes_token_only_when_access_is_on`); `settings/claude.ts`, `settings/server.ts` (tested), the page's sections, the rail gear and the drawer entry.
- Checked against a real local server in offscreen WebKit: the switch turns access on, `claude_env` gets the token, `/mcp` takes it (and refuses it after New token or with access off), the file is mode 600, no token in the log; the phone drawer starts with Settings; tmux 3.8 applies `-e` to a new session (checked on a separate tmux server).
- Choices: PUT with the token from the environment answers 409 too (the switch is disabled there anyway). The token passes through tmux's argument list for a moment, visible to `ps` on the PC: acceptable on Mihail's own machine.
- **Device check passed (Mihail, 2026-12-23):** access turned on in Settings, a new chat started from the PC app showed `spaternum` connected in `claude mcp list`.

## Related
[[02-mcp_spec]] · [[agile-dashboard_spec]] · [[ui-design_spec]] · [[favorites_spec]] · [[client-foundation_spec]] · [[projects_spec]] · [[ai-menu_spec]] · [[money_spec]]
