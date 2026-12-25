"""The exposure-matched check: every explorer given no later changes than ARiADNE met."""
import pytest

from darklab import robots
from eval.edits import maze_names
from eval.exposure import matched_edits
from eval.run import ROWS, minimum
from eval.summarise import races_digest, summarise

CONDITIONS = ("unchanged", "drop", "smash", "both")
CHANGED = CONDITIONS[1:]
RULES = ("mapped", "strict")


def test_only_the_changes_due_by_ariadne_s_last_decision_are_kept():
    edits = [{"step": s, "kind": "drop", "c": 1, "r": 1} for s in (3, 20, 21, 40)]
    assert [e["step"] for e in matched_edits(edits, {"steps": 20})] == [3, 20]


def test_ours_and_large4_use_four_and_large_stays_five():
    assert robots.MIN_UTILITY == {"ariadne": 3, "large": 5, "ours": 4}
    assert ROWS["large4"][0] == "large" and minimum("large4") == 4
    assert (minimum("large"), minimum("ours"), minimum("ariadne"), minimum("hdplanner")) == (5, 4, 3, None)


def test_the_published_rows_use_the_committed_mazes():
    assert len(maze_names()) == 300


def race(maze, end="explored", distance=100.0):
    return {"maze": maze, "end": end, "distance": distance, "steps": 10, "refused": 0, "stuck_at": None,
            "area": 1000, "coverage": 1.0, "plain_would_win": False, "edits_due": 2, "edits_changed": 1,
            "edits_skipped": 0, "why": None, "unseen_px": 0, "unseen_beyond_rubble_px": 0, "best_frontiers": None}


def row(published, matched=None):
    meta = {"edits_sha256": "e", "mazes_sha256": "m", "engine_sha256": "g", "sensor_px": 80, "commit": "c",
            "date": "d", "size_mb": 6.0, "params": 7, "decision_ms": 20.0, "network_ms": 2.0, "model_sha256": "x"}
    got = {"meta": meta, "rules": {rule: {c: published for c in CONDITIONS} for rule in RULES}}
    if matched is not None:
        got["exposure"] = {rule: {c: matched for c in CHANGED} for rule in RULES}
    return got


def mazes(explored, n=40, distance=100.0):
    return [race(str(i), "explored" if i < explored else "stopped", distance) for i in range(n)]


def test_a_difference_the_matched_check_does_not_show_is_not_clear():
    got = summarise({"ariadne": row(mazes(38)), "large": row(mazes(25), matched=mazes(38)),
                     "hdplanner": row(mazes(20), matched=mazes(20))})
    pair = {(p["a"], p["b"]): p for p in got["pairs"]["strict"]["smash"]}
    lost = pair["ariadne", "large"]["explored"]
    assert lost["diff"] > 0 and lost["ci"][0] > 0  # as raced, unchanged
    assert not lost["clear"] and not lost["supported"]
    kept = pair["ariadne", "hdplanner"]["explored"]
    assert kept["clear"] and kept["supported"]
    assert all(p["explored"]["supported"] for p in got["pairs"]["strict"]["unchanged"])
    block = got["exposureMatched"]["strict"]["smash"]
    assert block["large"]["explored"]["count"] == 38 and block["large"]["edits"] == {"due": 2.0, "changed": 1.0}
    assert block["large"]["vsAriadne"]["explored"]["diff"] == 0
    assert got["robots"]["large"]["strict"]["conditions"]["smash"]["explored"]["count"] == 25  # published row kept


def test_the_side_row_does_not_narrow_the_published_common_mazes():
    base = {"ariadne": row(mazes(40), mazes(40)), "large": row(mazes(40), mazes(40))}
    got = summarise({**base, "large4": row(mazes(30, distance=90), mazes(30, distance=90))})
    assert got["robots"]["large"]["mapped"]["conditions"]["drop"]["distance"] == {"mean": 100.0, "n": 40}
    assert got["robots"]["large4"]["mapped"]["conditions"]["drop"]["distance"] == {"mean": 90.0, "n": 30}
    assert got["robots"]["large4"]["name"] == "Large-Scale, minimum 4"
    pair = next(p for p in got["pairs"]["mapped"]["drop"] if (p["a"], p["b"]) == ("large", "large4"))
    assert pair["distance"]["n"] == 30 and pair["distance"]["diff"] == 10


def test_strict_smash_differences_with_an_unmatched_row_are_not_checked():
    got = summarise({"ariadne": row(mazes(38)), "large": row(mazes(25), matched=mazes(38)),
                     "hdplanner": row(mazes(20))})
    pair = {c: {(p["a"], p["b"]): p["explored"] for p in got["pairs"]["strict"][c]} for c in CONDITIONS}
    for c in ("smash", "both"):
        unchecked = pair[c]["ariadne", "hdplanner"]
        assert not unchecked["checked"] and not unchecked["supported"] and not unchecked["clear"]
    drop = pair["drop"]["ariadne", "hdplanner"]
    assert not drop["checked"] and drop["clear"]  # said to be unchecked, but not withdrawn
    assert pair["smash"]["ariadne", "large"]["checked"] and pair["unchanged"]["ariadne", "hdplanner"]["checked"]
    assert list(got["exposureMatched"]["strict"]["smash"]) == ["ariadne", "large"]
    assert not any(p["explored"]["clear"] for p in got["pairs"]["mapped"]["smash"] if not p["explored"]["checked"]
                   and p["explored"]["diff"] == 0)


def verification(published, **change):
    return {"engine_sha256": "new", "rows": {"ariadne": {
        "raced_engine_sha256": "g", "races_sha256": races_digest(published), "compared": 240, "differing": 0,
        **change}}}


def test_a_row_raced_on_older_code_needs_a_passing_recorded_check():
    old = row(mazes(40))
    new = row(mazes(40), matched=mazes(40))
    new["meta"]["engine_sha256"] = "new"
    rows = {"ariadne": old, "large": new}
    with pytest.raises(ValueError, match="engine_sha256"):
        summarise(rows)
    got = summarise(rows, verified=verification(old))
    assert got["meta"]["verification"]["rows"]["ariadne"]["compared"] == 240
    assert got["robots"]["ariadne"]["commit"] == "c"  # the commit it was really raced at
    for bad in ({"differing": 1}, {"races_sha256": "other"}, {"raced_engine_sha256": "other"}):
        with pytest.raises(ValueError, match="engine_sha256"):
            summarise(rows, verified=verification(old, **bad))
