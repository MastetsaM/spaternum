# Project repos: git over SSH, git-only user

Decided 2026-12-03 in conversation with Mihail.

## Decision
The PC pushes and pulls project repos on the server over **SSH**, as a `git` user whose shell is `git-shell` (git commands only, no shell). Only the PC's key is allowed; the server is reached over Tailscale only ([[2026-10-20-auth-tailscale-api-token]]).

## Why
- Standard git setup: no code of ours, works with every git tool.
- `git-shell` limits the account to git, so the key gives no shell on the Pi.

## Alternatives considered
- **Git over HTTP served by our server, with the API token:** one less system user, but code to write and maintain (wrapping `git http-backend`), and the API token would then also grant write access to every repo.

## Consequences
- Easier: nothing to build; clones are plain `git clone git@<pi>:projects/<name>`.
- Harder: one more user and key to set up on the Pi (and again on the home server). The repos must be owned by that user so pushes can update the checked-out files: the `api` container runs as the `git` user (decided 2026-12-11; setup in `ops/CONTEXT.md`) ([[2026-11-26-server-file-layout]]).

## Related
[[projects_spec]] · [[2026-11-26-project-files-on-server]] · [[2026-11-26-server-file-layout]] · [[2026-10-20-auth-tailscale-api-token]]
