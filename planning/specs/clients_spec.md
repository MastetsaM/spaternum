---
tags:
  - project/spaternum
  - spec
---

# Spec — Clients module, minimal (2026-12-22)

## What and why
Mihail asked for a client picker on the project page (2026-12-22). There was no Clients module to pick from, so this is the smallest one that makes the picker useful: a list of clients with a name and free notes. Everything else a client might hold (contacts, rates, invoices, voice notes about them) waits for a full Clients spec ([[PRD]], phase 5).

## Behaviour
- **Clients page** (`/clients`, the rail's Clients section, which was a placeholder): tiles with each client's name and the start of its notes, by name; **New client** asks for a name and opens the new client.
- **Client page** (`/clients/:id`): name and notes, edited in place with **Save**; the projects linked to it, each opening its project; **Archive** with a confirmation. An archived client's projects keep the link, and restoring it (Archive page, filter "Clients") brings it back.
- **Project page:** the right panel has **Client** under Status: a picker with **None** and every client, and an **Open** button (↗) next to it, opening the linked client's page, or, when it's archived, the Archive page filtered to clients. No **All clients** link (removed 2026-12-22, Mihail: clunky). An archived client still shows **by name**, "Acme (archived)", in the picker and on the grid (before 2026-12-22 it said "Client archived"). On the grid, a project shows its client's name ("No client" when none; "Client linked" if the client can't be loaded). An archived client's own page is read-only: when it was archived, its notes and projects, a link to the Archive page, no Save or Archive.
- Online only, like Projects: it calls the server each time.

## API
All under `/api/clients`, token required.

| Route | Does | Answers |
|---|---|---|
| `GET /api/clients` | non-archived clients, by name | `[Client]` |
| `POST /api/clients` | `{name, notes?}`; a blank name → `422` | `Client`, `201` |
| `GET /api/clients/{id}` | one client, archived ones too (2026-12-22, so a project can name its archived client) | `Client`; `404` unknown |
| `PATCH /api/clients/{id}` | changes only the fields sent (`name`, `notes`) | `Client`; `404` |
| `POST /api/clients/{id}/archive` | sets `archived_at` | `{status: "archived"}`; `404` |

`Client` = `{id, name, notes, created_at, updated_at, archived_at}` (`archived_at` added 2026-12-22; empty for active clients). The archive module lists archived clients as type `client` and restores them ([[archive_spec]]).

A project's client is set with `PATCH /api/projects/{id}` `{client_id}`, or `{client_id: null}` for none; an unknown client → `422`. `projects.client_id` has no foreign key, so the modules stay independent ([[projects_spec]]).

## Data
`clients` table (migration `clients/001_clients.sql`): `id`, `name`, `notes`, `created_at`, `updated_at`, `archived_at`.

## Acceptance criteria
1. Clients can be made, renamed, given notes, archived and restored, on PC and phone.
2. A project's client can be picked, changed and set back to None on its page; the grid shows the client's name.
3. A client's page lists its projects.

## Related
[[PRD]] · [[projects_spec]] · [[archive_spec]] · [[tasks]]
