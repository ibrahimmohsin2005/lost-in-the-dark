from darklab.metrics import paired, stuck_and_limit, summarise
from darklab.robots import Trace


def trace(end="explored", stuck_at=None, distance=100.0):
    return Trace([(0, 0)], distance, 0, 0, 0, end, stuck_at)


def test_stuck_and_move_limit_are_separate_figures():
    assert stuck_and_limit(trace()) == (False, False)
    assert stuck_and_limit(trace("limit")) == (False, True)
    assert stuck_and_limit(trace("stuck", 20)) == (True, True)
    # bounced for 20 moves, then an edit freed it
    assert stuck_and_limit(trace("explored", 30)) == (True, False)


def test_summary_counts_every_race():
    got = summarise([trace(), trace("stuck", 20), trace("limit"), trace("stopped")])
    assert (got["n"], got["explored"], got["stuck"], got["limit"], got["stuck_at_limit"]) == (4, 1, 1, 2, 1)


def test_distances_are_compared_only_where_both_explored():
    before = [trace(distance=100), trace("limit", distance=900), trace("stuck", 20)]
    after = [trace(distance=110), trace(distance=50), trace()]
    got = paired(before, after)
    assert got["both_explored"] == 1 and got["distance_before"] == 100 and got["distance_after"] == 110
    assert (got["stuck_fixed"], got["stuck_new"]) == (1, 0)
    assert (got["limit_fixed"], got["limit_new"]) == (2, 0)
