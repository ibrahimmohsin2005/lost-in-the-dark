"""Races on the 200 held-back TRAINING mazes, for choosing settings and versions.
Never the 300 evaluation mazes.

The mazes and the mixed plan are train.validate's; `drop` and `smash` are the
same times and places with every edit of one kind. Unchanged and drop races are
the same under both finish rules (tests/test_eval.py), so they are run once.
"""
import multiprocessing
import os
from pathlib import Path

from darklab import robots
from darklab.grid import from_png
from eval.race import RULES, one_race
from train.validate import held_back_races

CONDITIONS = ("unchanged", "drop", "smash", "mixed")
SMASHES = ("smash", "mixed")  # where the two rules can differ

_policies: dict = {}


def races() -> list[tuple[str, Path, list[dict]]]:
    """(condition, maze, edits), 200 of each condition."""
    validation = held_back_races()
    changed = [(path, edits) for condition, path, edits in validation if condition == "changed"]
    return ([("unchanged", path, []) for path, _ in changed]
            + [(kind, path, [{**e, "kind": kind} for e in edits]) for kind in ("drop", "smash")
               for path, edits in changed]
            + [("mixed", path, edits) for path, edits in changed])


def _race(job: tuple) -> tuple:
    robot, model, min_utility, rule, condition, maze, edits = job
    if model not in _policies:
        _policies.clear()
        _policies[model] = robots.Policy(robot, model)
    got = one_race(robot, from_png(maze), edits, policy=_policies[model], rule=rule, min_utility=min_utility)
    return got["end"], got["distance"]


def race_all(model: Path, min_utility: int, pool, conditions: tuple = CONDITIONS) -> dict:
    """{rule: {condition: [{maze, end, distance}]}} for one model at one minimum."""
    robot = "large" if model.name == "large.onnx" else "ours"  # the same graph; the minimum is passed in
    wanted = [(c, path, edits) for c, path, edits in races() if c in conditions]
    jobs = [(rule, c, path, edits) for rule in RULES for c, path, edits in wanted
            if rule == "mapped" or c in SMASHES]
    got = pool.map(_race, [(robot, str(model), min_utility, *job) for job in jobs], chunksize=4)
    out: dict = {rule: {c: [] for c in conditions} for rule in RULES}
    for (rule, c, path, _), (end, distance) in zip(jobs, got):
        record = {"maze": path.name, "end": end, "distance": distance}
        out[rule][c].append(record)
        if c not in SMASHES:
            out["strict"][c].append(record)
    return out


def pool(workers: int):
    return multiprocessing.get_context("spawn").Pool(workers, initializer=os.nice, initargs=(10,))
