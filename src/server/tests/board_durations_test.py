"""Card durations from the move history (planning/specs/agile-dashboard/01-server_spec.md, Durations)."""

from datetime import datetime, timedelta, timezone

from spaternum.board.durations import DAY, Move, durations, whole_days

MON_9 = datetime(2026, 12, 21, 9, 0, tzinfo=timezone.utc)  # a Monday


def day(n, hours=0.0):
    return MON_9 + timedelta(days=n, hours=hours)


def days(moves, now):
    step, total = durations(moves, now)
    return whole_days(step), whole_days(total)


def created(column="backlog", at=MON_9):
    return Move(None, column, at)


# ---- The spec's examples ------------------------------------------------------------------------------------


def test_under_a_day_is_zero():
    assert days([created()], MON_9.replace(hour=20)) == (0, 0)


def test_step_counts_from_the_last_move_total_from_creation():
    assert days([created(), Move("backlog", "analysis", day(2))], day(5)) == (3, 5)


def path_to_done():
    return [
        created(),
        Move("backlog", "analysis", day(2)),
        Move("analysis", "in_progress", day(3)),
        Move("in_progress", "review", day(7)),
        Move("review", "done", day(10)),
    ]


def test_in_done_both_stop_at_the_moment_it_got_there():
    assert days(path_to_done(), day(30)) == (3, 10)  # 3 days in Review, 10 days on the board
    assert durations(path_to_done(), day(30)) == durations(path_to_done(), day(300))


def test_leaving_done_restarts_the_step_and_resumes_the_total():
    moves = [*path_to_done(), Move("done", "in_progress", day(30))]
    assert days(moves, day(32)) == (2, 12)


def test_back_to_an_earlier_column_counts_from_the_return():
    moves = [created(), Move("backlog", "analysis", day(1)), Move("analysis", "backlog", day(4))]
    assert days(moves, day(6)) == (2, 6)


# ---- More cases ---------------------------------------------------------------------------------------------


def test_no_moves_after_creation():
    assert days([created("ready")], day(4, hours=23)) == (4, 4)


def test_created_in_done_is_zero_and_stopped():
    assert days([created("done")], day(50)) == (0, 0)


def test_created_in_done_then_reopened():
    moves = [created("done"), Move("done", "backlog", day(5))]
    assert days(moves, day(8)) == (3, 3)


def test_done_twice_does_not_count_either_stay():
    moves = [
        created(),
        Move("backlog", "done", day(2)),
        Move("done", "review", day(10)),
        Move("review", "done", day(11)),
    ]
    assert days(moves, day(40)) == (1, 3)


def test_many_moves_on_one_day():
    columns = ["backlog", "analysis", "ready", "in_progress", "review", "done"]
    moves = [created()] + [Move(a, b, day(0, hours=i)) for i, (a, b) in enumerate(zip(columns, columns[1:]), 1)]
    assert days(moves, day(0, hours=6)) == (0, 0)
    assert durations(moves, day(9)) == (3600, 5 * 3600)


def test_all_columns_in_the_same_second():
    columns = ["backlog", "analysis", "ready", "in_progress", "review", "done"]
    moves = [created()] + [Move(a, b, MON_9) for a, b in zip(columns, columns[1:])]
    assert days(moves, day(3)) == (0, 0)


def test_no_moves_at_all_is_zero():
    assert durations([], day(3)) == (0, 0)


# ---- Day boundaries, time zones, clock ----------------------------------------------------------------------


def test_a_day_is_24_hours_not_a_calendar_date():
    late = datetime(2026, 12, 21, 23, 0, tzinfo=timezone.utc)
    assert days([created(at=late)], late + timedelta(hours=2)) == (0, 0)  # past midnight, still 0
    assert days([created(at=late)], late + timedelta(hours=24) - timedelta(seconds=1)) == (0, 0)
    assert days([created(at=late)], late + timedelta(hours=24)) == (1, 1)


def test_time_zones_do_not_change_the_count():
    bucharest = timezone(timedelta(hours=2))
    start = datetime(2026, 12, 21, 23, 30, tzinfo=bucharest)  # 21:30 UTC
    now = datetime(2026, 12, 22, 21, 30, tzinfo=timezone.utc)  # exactly 24 h later
    assert durations([created(at=start)], now) == (DAY, DAY)


def test_daylight_saving_change_is_elapsed_time():
    # Europe/Bucharest went from +02:00 to +03:00 on 2026-03-29: wall clock 09:00 → 09:00 is only 23 h.
    before = datetime(2026, 3, 28, 9, 0, tzinfo=timezone(timedelta(hours=2)))
    after = datetime(2026, 3, 29, 9, 0, tzinfo=timezone(timedelta(hours=3)))
    assert days([created(at=before)], after) == (0, 0)


def test_clock_jumping_back_counts_as_zero_not_negative():
    assert durations([created(at=day(2))], day(1)) == (0, 0)
    moves = [created(), Move("backlog", "analysis", day(3)), Move("analysis", "ready", day(2))]  # clock went back
    assert durations(moves, day(4)) == (2 * DAY, 3 * DAY + 0 + 2 * DAY)


def test_whole_days_rounds_down_and_never_negative():
    assert [whole_days(s) for s in (0, DAY - 1, DAY, 2 * DAY + 5, -10)] == [0, 0, 1, 2, 0]
