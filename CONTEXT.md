---
tags:
  - project
  - project/spaternum
---

# CONTEXT — Spaternum

## What this is V 
Personal workspace ecosystem: a self-hosted server (Postgres, API, later AI) with PC and Android clients. Independent modules (notes, voice notes, projects, clients, code editor) converge on the server. Self-directed build, public on GitHub under AGPL-3.0.

Full picture — architecture, stack, phases, what's cut: [[PRD]]. How it's built: [[TECH]].

## Status
As of 2026-12-22:
- **Phase 1 (notes + voice notes), the calendar and notes with recordings are done** and run on the Pi over Tailscale, the PC app (`pnpm tauri dev`) and the Android app (release APK).
- **Projects** is built and in use: grid, import, file tree with a reader for every file type, editing, file tabs (side by side on the PC), chats in the app on the PC, and the phone opening or starting them through Remote Control ([[projects_spec]]).
- **Clients**, minimal: a list with notes, linked to projects ([[clients_spec]]).
- **Next:** the Projects device check ([[tasks]], Projects I.), then the Ideas in [[tasks]].

Ideas and loose ends: [[tasks]] under "Later".

## Workspaces
| Folder | Read first |
|---|---|
| `planning/` | `planning/CONTEXT.md` |
| `src/` | `src/CONTEXT.md` |
| `docs/` | `docs/CONTEXT.md` |
| `ops/` | `ops/CONTEXT.md` |

## Related
[[CLAUDE]] · [[PRD]] · [[TECH]] · [[tasks]] · [[portfolio]] · [[projects_spec]] · [[clients_spec]]
