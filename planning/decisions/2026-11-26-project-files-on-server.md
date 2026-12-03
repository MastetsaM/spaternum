# Project files live on the server; the PC keeps a working copy

Decided 2026-11-26 in conversation with Mihail.

## Decision
Each project's files (planning, docs, code) live on the server, one folder per project. Each project folder is a git repo on the server; the PC keeps a clone for coding and for the chat and pushes/pulls. The phone reads files from the server.

This updates [[2026-10-20-local-files-behind-interface]], which kept code-editor files on the PC only. The file interface (`list / read / write / watch`) stays: the PC side is still local files, now mirrored to the server.

## Why
- The phone must read a project's `.md` and `.pdf` files.
- The server is the source of truth and the backup ([[2026-10-21-sync-rxdb]]); a project shouldn't be lost with the PC.

## Alternatives considered
- **Files on the PC only:** simplest, but the phone sees nothing and there's no backup.
- **The app syncing files itself:** no push step, but sync code to write and no history. Git is already how Mihail works.

## Consequences
- Easier: phone access, backup, and later server-side AI over project files.
- Harder: changes made on the PC reach the server (and the phone) only after a push.

## Related
[[projects_spec]] · [[2026-10-20-local-files-behind-interface]] · [[2026-10-21-local-files-location]] · [[PRD]] · [[TECH]]
