"""How long a card has been in its column and on the board, from its move history
(planning/specs/agile-dashboard/01-server_spec.md, Durations). Pure functions: no SQL, no clock.

- **Step:** time since the last move into the current column (moving back to an earlier column starts from zero).
- **Total:** time since creation minus the time spent in Done: a stopwatch that stops at Done and runs again when
  the card leaves it.
- **In Done:** both keep the values they had when the card reached Done (the step is the time in the column before).

**A day** is 86 400 seconds of elapsed time, not a calendar date: times are stored as UTC instants (timestamptz),
so time zones and daylight-saving changes don't matter, and a card created at 23:00 is still `0d` at 01:00. Days are
whole and rounded down (`seconds // 86400`), so anything under 24 hours is `0`.

The moves come in the order they happened (the database's insertion order), not re-sorted by time: if the server
clock jumped back, a later move can carry an earlier time; such a negative stretch counts as zero.
"""

from collections.abc import Sequence
from datetime import datetime
from typing import NamedTuple

DAY = 86_400
DONE = "done"


class Move(NamedTuple):
    from_column: str | None  # None = the card was created here
    to_column: str
    moved_at: datetime  # timezone-aware


def _seconds(start: datetime, end: datetime) -> int:
    """Whole seconds from start to end; a negative stretch (clock jumped back) is 0."""
    return max(0, int((end - start).total_seconds()))


def durations(moves: Sequence[Move], now: datetime) -> tuple[int, int]:
    """(step_seconds, total_seconds) for a card with these moves (oldest first; the first is its creation) at `now`.
    No moves at all: (0, 0) — the caller passes a made-up creation move instead (see data.with_durations)."""
    if not moves:
        return 0, 0
    total = 0
    stretches: list[int] = []  # time in each column visit, in order
    for move, following in zip(moves, [*moves[1:], None]):
        end = following.moved_at if following is not None else now
        spent = _seconds(move.moved_at, end)
        stretches.append(spent)
        if move.to_column != DONE:
            total += spent
    if moves[-1].to_column == DONE:
        step = stretches[-2] if len(stretches) > 1 else 0  # the column before Done; created in Done → 0
    else:
        step = stretches[-1]
    return step, total


def whole_days(seconds: int) -> int:
    """Whole days, rounded down: under a day is 0."""
    return max(0, seconds) // DAY
