# CONTEXT — ops

Deployment and operations for the Spaternum server. Spec: [[deploy_spec]].

## Contents
| File | Purpose |
|---|---|
| `docker-compose.yml` | `db` (Postgres + pgvector) + `api` (the server, built from `src/server`). Data in bind mounts under `DATA_ROOT` |
| `.env` (not committed) | Postgres password, API token, `DATA_ROOT`, `LOG_LEVEL`, on the Pi `API_UID`/`API_GID` — see `.env.example`; `install.sh` creates it |
| `install.sh` | Once per machine: checks → creates `.env` and data folders → builds → starts `db` → migrates → starts `api` → prints the token |
| `update.sh` | On the Pi, after a change is tested on the PC: pull `main` → build → migrate → restart `api` |
| `build-apk.sh` | On the PC: release APK of the current checkout, signed with the debug key, for testing on the phone — see [[TECH]] |
| `backup.sh` | By hand: `pg_dump` + copy of `files/` into `DATA_ROOT/backups/<date-time>/`, keeps the last 7 |

Details and reasoning: [[TECH]] (Deployment), [[2026-10-20-deployment-docker-compose]].

## Data folders (`DATA_ROOT`)
`postgres/` (database), `files/` (the server's `/data`; audio in `files/audio/`), `backups/`. Docker does not create them — if the HDD isn't mounted, the containers fail to start instead of writing to the SD card.

## Project repos over SSH (not set up yet)
Projects live in `files/projects/<folder>/`, one git repo each, created by the server ([[projects_spec]], [[2026-12-03-project-git-over-ssh]]). The PC pushes and pulls them over SSH as a `git` user that can only run git. The `api` container runs as that same user (`API_UID`/`API_GID` in `ops/.env`), so whatever the server creates, a push can change (decided 2026-12-11; the alternative, a shared group, has more settings that can silently be wrong).

Once on the Pi, in this order:
```bash
# 1. The git user: git commands only, no shell
sudo useradd --create-home --shell /usr/bin/git-shell git
sudo install -d -m 700 -o git -g git ~git/.ssh
# 2. Let the PC in: on the PC, `cat ~/.ssh/id_ed25519.pub` (or `ssh-keygen -t ed25519` first if there's none);
#    on the Pi, paste that line into the file below
sudo -u git nano ~git/.ssh/authorized_keys && sudo chmod 600 ~git/.ssh/authorized_keys
# 3. The git user owns the server's files (audio included), and its home points at them
sudo mkdir -p /mnt/hdd/spaternum/files/projects /mnt/hdd/spaternum/files/ai
sudo chown -R git:git /mnt/hdd/spaternum/files
sudo -u git ln -s /mnt/hdd/spaternum/files/projects ~git/projects
sudo -u git ln -s /mnt/hdd/spaternum/files/ai ~git/ai
# 4. The server runs as the git user
cd ~/spaternum/ops
echo "API_UID=$(id -u git)" >> .env
echo "API_GID=$(id -g git)" >> .env
# 5. The AI library: shared.md from the PC (it's never in the public repo)
#    on the PC: scp ~/Documents/ClaudeNow/projects/spaternum/ops/data/files/ai/shared.md raspberrypi:/tmp/
sudo -u git cp /tmp/shared.md /mnt/hdd/spaternum/files/ai/ && rm /tmp/shared.md
sudo -u git git -C /mnt/hdd/spaternum/files/ai init --quiet --initial-branch=main
sudo -u git git -C /mnt/hdd/spaternum/files/ai config receive.denyCurrentBranch updateInstead
sudo -u git git -C /mnt/hdd/spaternum/files/ai add shared.md
sudo -u git git -C /mnt/hdd/spaternum/files/ai -c user.name=Spaternum -c user.email=spaternum@localhost commit -qm "shared.md"
# 6. Update and restart the server
./update.sh
```
Check from the PC, **before the first Open chat**: `ssh git@raspberrypi.<tailnet>.ts.net` (the same host name as the app's server address), answer `yes` to trust the Pi's key, and it should say interactive git shell is not enabled and close — that's right. The app clones without a terminal, so it can't answer that first question itself. Then **Open chat** on a project clones it into `~/Documents/Spaternum/projects/<folder>/`.
- If the Pi's `/etc/ssh/sshd_config` has an `AllowUsers` line, add `git` to it and `sudo systemctl restart ssh`.
- The app clones from the server address's host name, e.g. `git@raspberrypi.<tailnet>.ts.net:projects/<folder>`.

## Claude's board access (not set up yet)
A project's Claude chat reads and changes its board through the server's `/mcp`, with **Claude's own token** (`CLAUDE_TOKEN`, never the API token; the API token is refused on `/mcp` and Claude's on `/api`). Empty token → Claude access off (`403`). Spec: [[02-mcp_spec]]. Steps, once the feature is on `main`:
1. **Make the token** (on the PC): `openssl rand -hex 32`.
2. **Pi:** add `CLAUDE_TOKEN=<token>` to `~/spaternum/ops/.env`, then `./update.sh` (or `docker compose up -d api` to restart with the new `.env`). Check: `curl -s -o /dev/null -w '%{http_code}' -X POST https://raspberrypi.<tailnet>.ts.net/mcp` answers `401` (on, token missing), not `403` (off). The server's log says `Claude access (/mcp): on` at start.
3. **Dev server on the PC** (testing before the Pi): the same line in `src/server/.env`.
4. **PC environment** for Claude Code, so each project's `.mcp.json` can expand it in every chat the app starts in tmux. In `~/.bashrc` (with `export` in front) **and** `~/.config/environment.d/spaternum.conf` (the desktop session, so the Tauri app and its tmux get it):
   ```
   SPATERNUM_URL=https://raspberrypi.<tailnet>.ts.net
   SPATERNUM_CLAUDE_TOKEN=<token>
   ```
   Log out and in, then `tmux kill-server` once no chat is open, so new chats see them.
5. **Approve once** (no prompt per project): in `~/.claude/settings.json` add `"enabledMcpjsonServers": ["spaternum"]`.
6. **Shared rules:** in `files/ai/shared.md` (data folder only, never in the repo) add under the rules "Tasks live on each project's board in Spaternum, reached with the `spaternum` MCP tools; don't write `planning/tasks/tasks.md`." Then push `ai/`.
7. **Check:** the token and a project work, from the PC:
   ```bash
   curl -s -X POST "$SPATERNUM_URL/mcp" -H "Authorization: Bearer $SPATERNUM_CLAUDE_TOKEN" \
     -H 'X-Spaternum-Project: <folder>' -H 'Content-Type: application/json' \
     -H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2025-06-18' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```
   lists the eleven tools (`401` = token, `404` = folder). Then in a new project's clone `claude mcp list` shows `spaternum` connected (a warning naming a variable there means step 4 didn't reach that shell); in a chat, "list the board" answers with the cards; moving a card shows on the phone's open board without a refresh.
8. **Existing projects** have no `.mcp.json`: copy the template's (`src/server/spaternum/projects/template/.mcp.json`) with `{{FOLDER}}` replaced by the project's folder.

Every tool call is one line in the server's log: `mcp <folder> <tool> <arguments> -> ok` (or `-> error: …`); refused requests one warning with the reason and client address, never the token. `docker compose logs api | grep 'spaternum.mcp'`.

## Restore a backup
```bash
cd ops
docker compose stop api
docker compose exec -T db psql -U spaternum -d postgres -c "DROP DATABASE spaternum" -c "CREATE DATABASE spaternum"
docker compose exec -T db pg_restore -U spaternum -d spaternum < "$DATA_ROOT/backups/<date-time>/db.dump"
rsync -a --delete "$DATA_ROOT/backups/<date-time>/files/" "$DATA_ROOT/files/"
docker compose up -d --wait api
```
Restoring into an empty database was tested on the PC (2026-10-23); the full sequence above hasn't been run yet.

## Machines
- **Pi (production):** Raspberry Pi 4, 8 GB, ARM64, Docker + Portainer, Tailscale (`raspberrypi`). HDD at `/mnt/hdd` (ext4), `DATA_ROOT=/mnt/hdd/spaternum`. Checkout at `~/spaternum`. API on port **8001** (`API_PORT`; 8000 is taken, probably Portainer), served over HTTPS with `tailscale serve --bg 8001`. Runs `main` only. Portainer is for viewing containers and logs; deploying is done with the scripts.
- **Later:** a home server, likely x86_64 — same `install.sh` (tested on the PC).
- **Dev PC:** `docker compose up -d db` with `DATA_ROOT=./data` (git-ignored); the server runs with `uv run` (see `src/server`). A stopped container `spike-db` is left from the sync spike — safe to remove with `docker rm spike-db`. `tailscale serve` is off.

## Rules
- Never commit secrets (`.env`, tokens).
- The server is only reachable over Tailscale — ports are bound to `127.0.0.1`, other devices come in through `tailscale serve`.

## Related
[[CLAUDE]] · [[TECH]] · [[risks]] · [[deploy_spec]] · [[02-mcp_spec]]
