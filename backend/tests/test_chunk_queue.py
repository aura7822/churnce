from datetime import datetime, timedelta, timezone

from app import chunk_queue as q

T0 = datetime(2026, 1, 1, tzinfo=timezone.utc)
NOW = T0 + timedelta(minutes=5)


def item(i, mins, **kw):
    return q.QItem(id=i, session_id=kw.pop("session_id", f"s{i}"), created_at=T0 + timedelta(minutes=mins), **kw)


def ids(xs):
    return [x.id for x in xs]


def test_fcfs_oldest_first():
    xs = [item("b", 2), item("a", 1), item("c", 3)]
    assert ids(q.rank(xs, "fcfs", NOW)) == ["a", "b", "c"]


def test_edf_closest_deadline_first_and_none_last():
    xs = [item("a", 1, deadline=NOW + timedelta(seconds=30)), item("b", 2, deadline=NOW + timedelta(seconds=5)), item("m", 0, manual_review=True)]
    assert ids(q.rank(xs, "edf", NOW)) == ["b", "a", "m"]


def test_priority_flagged_then_signal_weight():
    xs = [item("slow", 1, signal="slow"), item("err", 2, signal="error"), item("flag", 3, flagged=True, signal="slow"), item("none", 0)]
    assert ids(q.rank(xs, "priority", NOW)) == ["flag", "err", "slow", "none"]


def test_fair_round_robin_by_session():
    xs = [item("a1", 1, session_id="A"), item("a2", 2, session_id="A"), item("a3", 3, session_id="A"), item("b1", 4, session_id="B"), item("c1", 5, session_id="C")]
    assert ids(q.rank(xs, "fair", NOW)) == ["a1", "b1", "c1", "a2", "a3"]


def test_hrrn_ages_older_chunks_up_but_rewards_short_service():
    old_big = item("old_big", 0, events=12)   # waited 300s, service 60s -> 6.0
    new_small = item("new_small", 4, events=1)  # waited 60s, service 5s -> 13.0
    assert ids(q.rank([old_big, new_small], "hrrn", NOW)) == ["new_small", "old_big"]
    ancient_big = item("ancient_big", -60, events=12)  # waited 3900s -> 66
    assert ids(q.rank([ancient_big, new_small], "hrrn", NOW))[0] == "ancient_big"


def test_manual_order_wins_over_algorithm():
    xs = [item("a", 1), item("b", 2, manual_rank=0), item("c", 3, manual_rank=1)]
    assert ids(q.rank(xs, "fcfs", NOW)) == ["b", "c", "a"]


def test_unknown_algorithm_falls_back_to_fcfs():
    xs = [item("b", 2), item("a", 1)]
    assert ids(q.rank(xs, "nonsense", NOW)) == ["a", "b"]


def test_every_listed_algorithm_is_implemented():
    xs = [item("a", 1), item("b", 2)]
    for a in q.ALGORITHM_IDS:
        assert sorted(ids(q.rank(xs, a, NOW))) == ["a", "b"]
    assert len(q.ALGORITHMS) == 5


def test_split_active_slots_ignore_flagged_and_manual():
    xs = [item("f", 0, flagged=True), item("m", 1, manual_review=True)] + [item(f"c{i}", 2 + i) for i in range(5)]
    active, waiting = q.split_active(q.rank(xs, "fcfs", NOW), 3)
    assert active == ["f", "m", "c0", "c1", "c2"] and waiting == ["c3", "c4"]


def test_slots_are_clamped():
    xs = [item(f"c{i}", i) for i in range(4)]
    assert q.split_active(xs, 0)[0] == ["c0"]
    assert len(q.split_active(xs, 999)[0]) == 4


def test_eta_waves():
    xs = [item(f"c{i}", i) for i in range(5)]
    assert q.eta_seconds(xs, 2, 30) == {"c0": 0, "c1": 0, "c2": 30, "c3": 30, "c4": 60}
