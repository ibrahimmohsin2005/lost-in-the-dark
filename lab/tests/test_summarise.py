"""The arithmetic of the report, on made-up races."""
import pytest

from eval.summarise import bootstrap, summarise, wilson

CONDITIONS = ("unchanged", "drop", "smash", "both")


def report(rows):
    """The mapped half of the summary, laid out as one rule's table."""
    got = summarise(rows)
    return {"meta": got["meta"], "pairs": got["pairs"]["mapped"],
            "robots": {r: {**x, **x["mapped"]} for r, x in got["robots"].items()}}


def race(maze, end="explored", distance=100.0, **extra):
    return {"maze": maze, "end": end, "distance": distance, "steps": 10, "refused": 0, "stuck_at": None,
            "area": 1000, "coverage": 1.0, "plain_would_win": False, "edits_due": 0, "edits_changed": 0,
            "edits_skipped": 0, "why": None, "unseen_px": 0, "unseen_beyond_rubble_px": 0,
            "best_frontiers": None, **extra}


def row(races, **meta):
    return {"meta": {"edits_sha256": "e", "mazes_sha256": "m", "engine_sha256": "g", "sensor_px": 80,
                     "commit": "c", "date": "d", "size_mb": 6.0, "params": 7, "decision_ms": 20.0,
                     "network_ms": 2.0, "model_sha256": "x", **meta},
            "rules": {rule: {c: races for c in CONDITIONS} for rule in ("mapped", "strict")}}


def test_wilson_intervals():
    assert wilson(0, 10) == pytest.approx((0.0, 0.2775), abs=1e-4)
    assert wilson(5, 10) == pytest.approx((0.2366, 0.7634), abs=1e-4)
    assert wilson(10, 10) == pytest.approx((0.7225, 1.0), abs=1e-4)


def test_bootstrap_is_seeded_and_covers_the_mean():
    values = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
    low, high = bootstrap(values)
    assert (low, high) == bootstrap(values)
    assert 1 < low < 3.5 < high < 6
    assert bootstrap([5.0] * 4) == (5.0, 5.0)


def test_distance_only_on_mazes_every_explorer_explored():
    got = report({"ariadne": row([race("a", distance=100), race("b", distance=200), race("c", distance=10)]),
                     "large": row([race("a", distance=110), race("b", distance=230),
                                   race("c", "stuck", 5, stuck_at=20)])})
    assert got["robots"]["ariadne"]["conditions"]["smash"]["distance"] == {"mean": 150.0, "n": 2}
    assert got["robots"]["large"]["conditions"]["smash"]["distance"] == {"mean": 170.0, "n": 2}
    pair = got["pairs"]["smash"][0]
    assert (pair["a"], pair["b"], pair["distance"]["diff"], pair["distance"]["n"]) == ("ariadne", "large", -20.0, 2)


def test_stopping_early_never_gains():
    full = [race("a", distance=900), race("b", distance=900)]
    quits = [race("a", distance=900), race("b", "stopped", 1, coverage=0.1, why="behind_gone_wall", best_frontiers=0)]
    got = report({"ariadne": row(full), "large": row(quits)})
    large = got["robots"]["large"]["conditions"]["both"]
    assert large["distance"] == {"mean": 900.0, "n": 1}
    assert large["explored"]["count"] == 1 and large["explored"]["share"] == 0.5
    assert large["stopped"]["count"] == 1
    assert got["robots"]["large"]["stoppedWhy"]["both"] == {"behind_gone_wall": 1}


def test_every_way_of_ending_is_counted_with_an_interval():
    ends = ["explored", "stopped", "trapped", "stuck", "limit"]
    races = [race(str(i), end, stuck_at=20 if end in ("stuck", "explored") else None) for i, end in enumerate(ends)]
    cell = report({"large": row(races)})["robots"]["large"]["conditions"]["drop"]
    assert [cell[end]["count"] for end in ends] == [1, 1, 1, 1, 1] and cell["n"] == 5
    assert cell["everStuck"]["count"] == 2  # metrics.py: stuck at any time
    assert cell["stuck"]["ci"] == pytest.approx(list(wilson(1, 5)))


def test_a_difference_is_clear_only_if_its_interval_leaves_zero_out():
    a = [race(str(i), distance=100 + i) for i in range(40)]
    worse = [race(str(i), distance=150 + i) for i in range(40)]
    noisy = [race(str(i), distance=100 + i + (-1) ** i * 30) for i in range(40)]
    clear = report({"ariadne": row(a), "large": row(worse)})["pairs"]["unchanged"][0]
    assert clear["distance"]["clear"] and clear["distance"]["diff"] == -50
    assert not clear["explored"]["clear"]
    assert not report({"ariadne": row(a), "large": row(noisy)})["pairs"]["unchanged"][0]["distance"]["clear"]


@pytest.mark.parametrize("key", ["edits_sha256", "mazes_sha256", "engine_sha256"])
def test_rows_run_on_different_things_are_refused(key):
    with pytest.raises(ValueError, match=key):
        report({"ariadne": row([race("a")]), "large": row([race("a")], **{key: "other"})})


def test_ours_joins_as_one_more_row():
    got = report({r: row([race("a")]) for r in ("ours", "large", "ariadne")})
    assert list(got["robots"]) == ["ariadne", "large", "ours"] and got["meta"]["mazes"] == 1
    assert len(got["pairs"]["drop"]) == 3


def test_stopped_races_are_described():
    stopped = [race("a", "stopped", why="open_route", unseen_px=300, best_frontiers=2),
               race("b", "stopped", why="open_route", unseen_px=500, best_frontiers=0),
               race("c", "stopped", why="behind_gone_wall", unseen_px=9000, unseen_beyond_rubble_px=8000,
                    best_frontiers=0)]
    detail = report({"large": row(stopped)})["robots"]["large"]["stoppedDetail"]["smash"]
    assert detail["open_route"] == {"n": 2, "medianUnseenPx": 400, "onlyRubbleUnseen": 2, "withFrontierInView": 1}
    assert detail["behind_gone_wall"] == {"n": 1, "medianUnseenPx": 9000, "onlyRubbleUnseen": 0, "withFrontierInView": 0}


def test_each_rule_has_its_own_shares_mazes_and_pairs():
    mapped = [race("a", distance=80), race("b", distance=90)]
    strict = [race("a", distance=100), race("b", "stopped", 90, why="behind_gone_wall", best_frontiers=0)]
    both = row(mapped)
    both["rules"]["strict"] = {c: strict for c in CONDITIONS}
    got = summarise({"ariadne": both, "large": both})
    large = got["robots"]["large"]
    assert large["mapped"]["conditions"]["smash"]["explored"]["count"] == 2
    assert large["strict"]["conditions"]["smash"]["explored"]["count"] == 1
    assert large["mapped"]["conditions"]["smash"]["distance"] == {"mean": 85.0, "n": 2}
    assert large["strict"]["conditions"]["smash"]["distance"] == {"mean": 100.0, "n": 1}
    assert got["pairs"]["strict"]["smash"][0]["distance"]["n"] == 1 and got["meta"]["mainRule"] == "mapped"
