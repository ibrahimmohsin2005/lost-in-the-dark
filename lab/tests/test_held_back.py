"""The held-back experiments: their plans and the rules that pick a winner."""
import random

from eval.choose import choose
from eval.held_back import CONDITIONS, races
from eval.thresholds import recommend
from train.shift_env import SEED, edit_plan, split_mazes


def test_the_races_are_validations_mazes_with_drop_and_smash_variants():
    got = races()
    assert len(got) == 800 and [c for c, *_ in got[::200]] == list(CONDITIONS)
    held_back = split_mazes()[1]
    assert [path for c, path, _ in got if c == "mixed"] == list(held_back)
    mixed = got[600][2]
    assert mixed == edit_plan(random.Random(f"{SEED}-val-{held_back[0].name}"))  # as train.validate has it
    assert [e["step"] for e in got[200][2]] == [e["step"] for e in mixed] and {e["kind"] for e in got[200][2]} == {"drop"}


def run(mapped, distance=100.0, n=10):
    """`mapped` of n mazes mapped, at this distance."""
    return [{"end": "explored" if i < mapped else "stopped", "distance": distance} for i in range(n)]


def value(drop, mixed, unchanged_distance=100.0):
    return {"unchanged": run(10, unchanged_distance), "drop": run(drop), "smash": run(5), "mixed": run(mixed)}


def test_the_recommendation_counts_drop_and_mixed_within_five_percent():
    assert recommend({5: value(6, 6), 3: value(8, 8), 2: value(9, 9, 106)}) == 3
    assert recommend({5: value(6, 6), 3: value(8, 7), 4: value(7, 8), 1: value(8, 7)}) == 4  # a tie: nearest 5
    assert recommend({5: value(9, 9), 4: value(8, 8)}) == 5


def version(changed, changed_distance=100.0, unchanged_distance=100.0):
    return {"unchanged": run(10, unchanged_distance), "mixed": run(changed, changed_distance)}


def test_the_chosen_version_maps_most_then_walks_least_and_keeps_old_routes():
    large = version(5)
    assert choose(large, {"a": version(6), "b": version(8, 120), "c": version(9, 90, 106)}) == "b"
    assert choose(large, {"a": version(8, 120), "b": version(8, 110)}) == "b"
    assert choose(large, {"a": version(9, 90, 120)}) is None
