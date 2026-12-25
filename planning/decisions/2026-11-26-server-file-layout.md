# Server file layout: projects, AI library, template

Decided 2026-11-26 in conversation with Mihail.

## Decision
```
DATA_ROOT/
  postgres/          database: notes, all metadata, the search index (pgvector)
  backups/
  files/
    audio/<id>.webm              recordings (unchanged)
    invoices/<pdf_id>.pdf        invoice PDFs, a new id per upload ([[money/11-server2_spec]], 2026-12-25)
    projects/<name>/             one git repo per project, laid out by the template
    ai/                          one git repo for the AI library
      shared.md                  Mihail's identity + the shared rules, read by every chat
      agents/<name>.md
      skills/<name>/SKILL.md
    templates/project/           the project template
```
- **Project folders by name**, fixed at creation. Renaming a project changes only the name shown in the app, never the folder, so the PC's git remote never breaks.
- **Plain files on disk:** each repo keeps a normal checked-out copy; pushes from the PC update it directly (`receive.denyCurrentBranch=updateInstead`). The server never edits these files, except when creating a project from the template (as a commit).
- **`shared.md`** holds what every project used to copy: the Identity section (who Mihail is, goals, where he needs help, voice) and the shared rules (plain language, say when unsure, free software, …). Each project's `CLAUDE.md` keeps only its own rules.
- **Notes stay in the database**, not files.

## Why
- One copy of each file that the phone, the search index and Mihail can read as-is.
- On the server, projects are no longer inside the ClaudeNow vault, whose `CLAUDE.md` they inherited; `shared.md` replaces that without a copy per project.
- Readable folder names are easier to browse and debug.

## Alternatives considered
- **Bare git repos, files read through git:** no working copy, but nothing to browse and every reader needs git.
- **Folders by ID:** never break, but unreadable.
- **Identity and rules copied into each project:** one edit becomes N edits.

## Consequences
- Easier: browsing, backups (one folder), indexing.
- Harder: a folder name can drift from the project's name after a rename.

## Related
[[projects_spec]] · [[2026-11-26-project-files-on-server]] · [[2026-10-20-audio-opus-files-on-disk]] · [[2026-10-20-database-postgres-pgvector]] · [[tasks]]
