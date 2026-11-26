# Project files live on the server; the PC keeps a working copy

Decided 2026-11-26 in conversation with Mihail.

## Decision
Each project's files (planning, docs, code) live on the server, one folder per project. The PC keeps a local working copy for coding and for the chat. The phone reads files from the server.

This updates [[2026-10-20-local-files-behind-interface]], which kept code-editor files on the PC only. The file interface (`list / read / write / watch`) stays: the PC side is still local files, now mirrored to the server.

## Why
- The phone must read a project's `.md` and `.pdf` files.
- The server is the source of truth and the backup ([[2026-10-21-sync-rxdb]]); a project shouldn't be lost with the PC.

## Alternatives considered
- **Files on the PC only:** simplest, but the phone sees nothing and there's no backup.

## Consequences
- Easier: phone access, backup, and later server-side AI over project files.
- Harder: the PC copy and the server must stay in step — how is open ([[projects_spec]], open question 1).

## Related
[[projects_spec]] · [[2026-10-20-local-files-behind-interface]] · [[2026-10-21-local-files-location]] · [[PRD]] · [[TECH]]
