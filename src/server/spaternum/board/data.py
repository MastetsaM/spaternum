"""The board's service layer: the routes and the MCP tools both call these, so the rules and the live events live in
one place (planning/specs/agile-dashboard/00-contract_spec.md, API).

Each function takes `conn` first; where it scopes a call it takes `project_id` (MCP passes its project, the routes
pass None = any project). They return dicts in the API shapes (models.py), or None for "not found" (unknown,
archived, its project archived or unknown, or another project's when scoped). They raise Invalid (→ 422) and
Taken (→ 409).

Rules (01-server_spec): durations (board/durations.py), order within a column, the feature check, hiding archived
projects' cards, a board event on every write that changed something, the blocked rules, latest write wins per field
(each PATCH writes the fields it carries; no version check).
"""

import logging
import re
import uuid
from datetime import date
from uuid import UUID

from psycopg import Connection, errors

from spaternum import live, projects
from spaternum.board.durations import Move, durations, whole_days
from spaternum.board.models import COLUMNS

log = logging.getLogger("spaternum.board")

CARD_COLUMNS = (
    "c.id, c.project_id, c.title, c.description, c.column_id AS \"column\", c.blocked, c.blocked_reason,"
    " c.due_date, c.feature_id, c.created_at, c.updated_at,"
    " (SELECT count(*) FROM board_comments m WHERE m.card_id = c.id)::int AS comment_count"
)
COMMENT_COLUMNS = "id, card_id, body, created_at, updated_at, edited_at"
FEATURE_COLUMNS = "id, project_id, name, spec_path, created_at, updated_at"
CARD_FIELDS = ("title", "description", "due_date", "feature_id", "blocked", "blocked_reason")
FEATURE_FIELDS = ("name", "spec_path")
TOTAL_KEY = "_total_seconds"  # with_durations → board_order only; never in an answer


class Invalid(Exception):
    """Something the caller sent breaks a board rule (→ 422, the message as the detail)."""


class Taken(Exception):
    """A name already used (→ 409, the message as the detail)."""


# ---- Rules: durations, order, live events -------------------------------------------------------------------


def with_durations(conn: Connection, cards: list[dict]) -> list[dict]:
    """Adds step_days and total_days to each card (board/durations.py), with one query for the moves of all the
    cards, timed by the database's clock. Also keeps the total in seconds under TOTAL_KEY for board_order, which
    removes it. A card with no history row (shouldn't exist) counts from created_at in its current column, with one
    warning per call."""
    if not cards:
        return cards
    rows = conn.execute(
        "SELECT card_id, from_column, to_column, moved_at FROM board_moves WHERE card_id = ANY(%s) ORDER BY id",
        ([c["id"] for c in cards],),
    ).fetchall()
    now = conn.execute("SELECT now() AS now").fetchone()["now"]
    history: dict[UUID, list[Move]] = {}
    for r in rows:
        history.setdefault(r["card_id"], []).append(Move(r["from_column"], r["to_column"], r["moved_at"]))
    missing = []
    for card in cards:
        moves = history.get(card["id"])
        if not moves:
            missing.append(card["id"])
            moves = [Move(None, card["column"], card["created_at"])]
        step, total = durations(moves, now)
        card["step_days"] = whole_days(step)
        card["total_days"] = whole_days(total)
        card[TOTAL_KEY] = total
    if missing:
        log.warning("board cards with no history row, counted from created_at: %s", ", ".join(map(str, missing)))
    return cards


def _order_key(card: dict):
    due = card["due_date"]
    return (
        COLUMNS.index(card["column"]),
        due is None,  # no due date last
        due or date.min,  # closest (an overdue date is the closest) first
        -card.get(TOTAL_KEY, 0),  # old work surfaces
        card["created_at"],
        card["id"],
    )


def board_order(cards: list[dict]) -> list[dict]:
    """The cards in board order: by column in COLUMNS order; within a column by due date (none last), then the
    longest total, then created_at, then id (a stable order). Needs with_durations first; drops its TOTAL_KEY."""
    ordered = sorted(cards, key=_order_key)
    for card in ordered:
        card.pop(TOTAL_KEY, None)
    return ordered


def changed(conn: Connection, project_id: UUID) -> None:
    """Called after every write that changed something: the board event goes out in the write's transaction, so
    only if the write commits. A NOTIFY error rolls the write back, as any SQL error (01-server_spec, Error paths)."""
    live.notify(conn, live.board_event(project_id))


def _check_blocked(blocked: bool, reason: str | None) -> None:
    """A reason needs the card to be blocked (a blank reason is no reason)."""
    if reason and reason.strip() and not blocked:
        raise Invalid("a reason needs the card to be blocked")


def _check_text(**values: str | None) -> None:
    """Text Postgres can store: no NUL character, no lone surrogate (01-server_spec, Error paths: bad input is a
    422 with a message, never a 500). Keyword names are the field names in the message ("blocked_reason" →
    "blocked reason")."""
    for name, value in values.items():
        if not isinstance(value, str):
            continue
        what = name.replace("_", " ")
        if "\x00" in value:
            raise Invalid(f"the {what} contains a NUL character")
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            raise Invalid(f"the {what} is not valid text")


def _check_spec_path(path: str | None) -> None:
    """A feature's spec is a relative path inside the project: not absolute, no `..` part (00-contract, API)."""
    if path is None:
        return
    _check_text(spec_path=path)
    if path.startswith(("/", "\\")) or re.match(r"[A-Za-z]:", path) or ".." in re.split(r"[\\/]", path):
        raise Invalid("the spec path must be a path inside the project, like planning/specs/notes_spec.md")


# ---- Helpers ------------------------------------------------------------------------------------------------


def _project(conn: Connection, project_id: UUID) -> dict | None:
    """The project if it exists and isn't archived (through the projects module's public function)."""
    return projects.get(conn, project_id)


def _finish(conn: Connection, cards: list[dict], names: dict[UUID, str]) -> list[dict]:
    for card in cards:
        card["project_name"] = names[card["project_id"]]
    return board_order(with_durations(conn, cards))


def _card_row(
    conn: Connection, id: UUID, project_id: UUID | None, lock: bool = False
) -> tuple[dict, dict] | None:
    """(card row, project) for a card on the board whose project is active; None otherwise. Writes pass
    lock=True: the row stays locked until the transaction ends, so a write waiting behind another one (an archive,
    a move) sees what that one left — an archived card is then not found, a card already moved isn't moved again."""
    card = conn.execute(
        f"SELECT {CARD_COLUMNS} FROM board_cards c WHERE c.id = %s AND c.archived_at IS NULL"
        + (" FOR UPDATE OF c" if lock else ""),
        (id,),
    ).fetchone()
    if card is None or (project_id is not None and str(card["project_id"]) != str(project_id)):
        return None
    project = _project(conn, card["project_id"])
    if project is None:
        return None
    return card, project


def _check_feature(conn: Connection, project_id: UUID, feature_id: UUID | None) -> None:
    """A card's feature must be one of its project's features (an unknown id gets the same answer)."""
    if feature_id is None:
        return
    found = conn.execute(
        "SELECT 1 FROM board_features WHERE id = %s AND project_id = %s", (feature_id, project_id)
    ).fetchone()
    if found is None:
        raise Invalid("the feature belongs to another project")


# ---- Cards --------------------------------------------------------------------------------------------------


def list_cards(conn: Connection, project_id: UUID, feature_id: UUID | None = None) -> list[dict] | None:
    """One project's cards on the board, in board order. None if the project is unknown or archived."""
    project = _project(conn, project_id)
    if project is None:
        return None
    cards = conn.execute(
        f"SELECT {CARD_COLUMNS} FROM board_cards c WHERE c.project_id = %s AND c.archived_at IS NULL"
        " AND (%s::uuid IS NULL OR c.feature_id = %s) ORDER BY c.created_at, c.id",
        (project_id, feature_id, feature_id),
    ).fetchall()
    return _finish(conn, cards, {project["id"]: project["name"]})


def list_all_cards(conn: Connection, project_id: UUID | None = None, feature_id: UUID | None = None) -> list[dict]:
    """All boards: the cards of every active project (archived projects' cards are left out), both filters
    optional. A project filter naming an archived or unknown project gives []."""
    names = {p["id"]: p["name"] for p in projects.list_projects(conn)}
    if project_id is not None:
        names = {project_id: names[project_id]} if project_id in names else {}
    if not names:
        return []
    cards = conn.execute(
        f"SELECT {CARD_COLUMNS} FROM board_cards c WHERE c.project_id = ANY(%s) AND c.archived_at IS NULL"
        " AND (%s::uuid IS NULL OR c.feature_id = %s) ORDER BY c.created_at, c.id",
        (list(names), feature_id, feature_id),
    ).fetchall()
    return _finish(conn, cards, names)


def _card(conn: Connection, id: UUID, project_id: UUID | None = None) -> dict | None:
    """One card in the Card shape, or None."""
    found = _card_row(conn, id, project_id)
    if found is None:
        return None
    card, project = found
    return _finish(conn, [card], {project["id"]: project["name"]})[0]


def get_card(conn: Connection, id: UUID, project_id: UUID | None = None) -> dict | None:
    """One card with its comments, oldest first (CardDetail)."""
    card = _card(conn, id, project_id)
    if card is None:
        return None
    card["comments"] = conn.execute(
        f"SELECT {COMMENT_COLUMNS} FROM board_comments WHERE card_id = %s ORDER BY created_at, id", (id,)
    ).fetchall()
    return card


def create_card(conn: Connection, project_id: UUID, new: dict) -> dict | None:
    """A new card and its first history row (from_column NULL). `new` has the NewCard fields.
    None if the project is unknown or archived."""
    _check_text(**{k: new.get(k) for k in ("title", "description", "blocked_reason")})
    if _project(conn, project_id) is None:
        return None
    if new.get("column", "backlog") not in COLUMNS:
        raise Invalid(f"unknown column '{new['column']}'")
    _check_feature(conn, project_id, new.get("feature_id"))
    _check_blocked(new.get("blocked", False), new.get("blocked_reason", ""))
    id = uuid.uuid4()
    row = {
        "id": id,
        "project_id": project_id,
        "title": new["title"],
        "description": new.get("description", ""),
        "column_id": new.get("column", "backlog"),
        "blocked": new.get("blocked", False),
        "blocked_reason": new.get("blocked_reason", ""),
        "due_date": new.get("due_date"),
        "feature_id": new.get("feature_id"),
    }
    conn.execute(
        "INSERT INTO board_cards (id, project_id, title, description, column_id, blocked, blocked_reason,"
        " due_date, feature_id) VALUES (%(id)s, %(project_id)s, %(title)s, %(description)s, %(column_id)s,"
        " %(blocked)s, %(blocked_reason)s, %(due_date)s, %(feature_id)s)",
        row,
    )
    conn.execute(
        "INSERT INTO board_moves (card_id, from_column, to_column) VALUES (%s, NULL, %s)", (id, row["column_id"])
    )
    changed(conn, project_id)
    return _card(conn, id)


def change_card(conn: Connection, id: UUID, fields: dict, project_id: UUID | None = None) -> dict | None:
    """Changes only the fields given (CardChange); due_date / feature_id None clear them. Latest write wins per
    field: no version check. `blocked: false` clears the reason too; a reason while the card isn't (and doesn't
    become) blocked is Invalid. Fields equal to what is stored don't count: if nothing differs, the card is
    unchanged (updated_at too) and no event is sent."""
    _check_text(**{k: fields.get(k) for k in ("title", "description", "blocked_reason")})
    found = _card_row(conn, id, project_id, lock=True)
    if found is None:
        return None
    card, _ = found
    fields = {k: v for k, v in fields.items() if k in CARD_FIELDS}
    if "feature_id" in fields:
        _check_feature(conn, card["project_id"], fields["feature_id"])
    blocked = fields.get("blocked", card["blocked"])
    _check_blocked(blocked, fields.get("blocked_reason"))
    if "blocked" in fields and not blocked:
        fields["blocked_reason"] = ""
    fields = {k: v for k, v in fields.items() if card[k] != v}
    if not fields:
        return _card(conn, id)
    sets = ", ".join(f"{k} = %({k})s" for k in fields)
    conn.execute(f"UPDATE board_cards SET {sets}, updated_at = now() WHERE id = %(id)s", {**fields, "id": id})
    changed(conn, card["project_id"])
    return _card(conn, id)


def move_card(conn: Connection, id: UUID, column: str, project_id: UUID | None = None) -> dict | None:
    """Moves it and adds a history row. The same column: nothing happens, no row."""
    if column not in COLUMNS:
        raise Invalid(f"unknown column '{column}'")
    found = _card_row(conn, id, project_id, lock=True)
    if found is None:
        return None
    card, _ = found
    if card["column"] != column:
        conn.execute("UPDATE board_cards SET column_id = %s, updated_at = now() WHERE id = %s", (column, id))
        conn.execute(
            "INSERT INTO board_moves (card_id, from_column, to_column) VALUES (%s, %s, %s)",
            (id, card["column"], column),
        )
        changed(conn, card["project_id"])
    return _card(conn, id)


def archive_card(conn: Connection, id: UUID) -> dict | None:
    """Takes it off the board (archived_at = now). None if unknown, already archived, or its project archived.
    Only the app archives: MCP has no archive tool."""
    found = _card_row(conn, id, None, lock=True)
    if found is None:
        return None
    card, _ = found
    conn.execute("UPDATE board_cards SET archived_at = now() WHERE id = %s", (id,))
    changed(conn, card["project_id"])
    return {"status": "archived"}


# ---- Comments -----------------------------------------------------------------------------------------------


def add_comment(conn: Connection, card_id: UUID, body: str, project_id: UUID | None = None) -> dict | None:
    _check_text(comment=body)
    found = _card_row(conn, card_id, project_id, lock=True)
    if found is None:
        return None
    card, _ = found
    comment = conn.execute(
        f"INSERT INTO board_comments (id, card_id, body) VALUES (%s, %s, %s) RETURNING {COMMENT_COLUMNS}",
        (uuid.uuid4(), card_id, body),
    ).fetchone()
    changed(conn, card["project_id"])
    return comment


def edit_comment(conn: Connection, id: UUID, body: str) -> dict | None:
    """edited_at and updated_at = now only when the body differs. None if the comment is unknown, or its card is
    off the board (archived, or its project archived). The card is locked first, as in every card write."""
    _check_text(comment=body)
    comment = conn.execute(f"SELECT {COMMENT_COLUMNS} FROM board_comments WHERE id = %s", (id,)).fetchone()
    if comment is None:
        return None
    found = _card_row(conn, comment["card_id"], None, lock=True)
    if found is None:
        return None
    comment = conn.execute(f"SELECT {COMMENT_COLUMNS} FROM board_comments WHERE id = %s", (id,)).fetchone()
    if comment["body"] == body:
        return comment
    comment = conn.execute(
        f"UPDATE board_comments SET body = %s, edited_at = now(), updated_at = now() WHERE id = %s"
        f" RETURNING {COMMENT_COLUMNS}",
        (body, id),
    ).fetchone()
    changed(conn, found[0]["project_id"])
    return comment


# ---- Features -----------------------------------------------------------------------------------------------


def list_features(conn: Connection, project_id: UUID) -> list[dict] | None:
    """The project's features by name. None if the project is unknown or archived."""
    if _project(conn, project_id) is None:
        return None
    return conn.execute(
        f"SELECT {FEATURE_COLUMNS} FROM board_features WHERE project_id = %s ORDER BY lower(name), id",
        (project_id,),
    ).fetchall()


def _taken(name: str) -> Taken:
    return Taken(f"a feature named '{name}' already exists")


def create_feature(conn: Connection, project_id: UUID, name: str, spec_path: str | None) -> dict | None:
    """None if the project is unknown or archived; Taken if the name is used in this project (case ignored)."""
    _check_text(feature_name=name)
    _check_spec_path(spec_path)
    if _project(conn, project_id) is None:
        return None
    feature = conn.execute(
        f"INSERT INTO board_features (id, project_id, name, spec_path) VALUES (%s, %s, %s, %s)"
        f" ON CONFLICT DO NOTHING RETURNING {FEATURE_COLUMNS}",
        (uuid.uuid4(), project_id, name, spec_path),
    ).fetchone()
    if feature is None:
        raise _taken(name)
    changed(conn, project_id)
    return feature


def change_feature(conn: Connection, id: UUID, fields: dict, project_id: UUID | None = None) -> dict | None:
    """Renames it or changes its spec (spec_path None clears it). None if unknown, another project's when scoped,
    or its project archived; Taken if the new name is used in its project."""
    _check_text(feature_name=fields.get("name"))
    _check_spec_path(fields.get("spec_path"))
    feature = conn.execute(f"SELECT {FEATURE_COLUMNS} FROM board_features WHERE id = %s", (id,)).fetchone()
    if feature is None or (project_id is not None and str(feature["project_id"]) != str(project_id)):
        return None
    if _project(conn, feature["project_id"]) is None:
        return None
    fields = {k: v for k, v in fields.items() if k in FEATURE_FIELDS and feature[k] != v}
    if not fields:  # nothing differs: unchanged, no event
        return feature
    sets = ", ".join(f"{k} = %({k})s" for k in fields)
    try:
        with conn.transaction():  # a savepoint: a clash leaves the caller's transaction usable
            feature = conn.execute(
                f"UPDATE board_features SET {sets}, updated_at = now() WHERE id = %(id)s RETURNING {FEATURE_COLUMNS}",
                {**fields, "id": id},
            ).fetchone()
    except errors.UniqueViolation:
        raise _taken(fields["name"])
    changed(conn, feature["project_id"])
    return feature
