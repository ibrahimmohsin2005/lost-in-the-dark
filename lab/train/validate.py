"""Race a version on the 200 held-back mazes, unchanged and changed.

Usage: python -m train.validate --tag before [--checkpoint PATH] [--workers N]
The version is exported to ONNX and raced by darklab.robots.run_race, so this is
exactly what the site would run. Results go to train/out/validation-TAG.json and
are compared, maze by maze, with the released `large` weights (kept in
original.json once raced).
"""
import argparse
import json
import os
import random
from collections.abc import Callable
from dataclasses import asdict
from pathlib import Path

from darklab.export import export_network
from darklab.metrics import paired, summarise
from darklab.robots import Trace
from train.learner import RELEASED, Learner, networks
from train.shift_env import LAB, SEED, edit_plan, split_mazes
from train.workers import Workers

OUT = LAB / "train" / "out"
CONDITIONS = ("unchanged", "changed")
# Best: most changed mazes fully explored, then the shortest changed routes, among
# versions whose unchanged routes are at most this much longer than the original's.
DISTANCE_SLACK = 1.05


class Stopped(Exception):
    """Asked to stop part of the way through a validation."""


def interval(target: int) -> int:
    """Runs between validations: about five in a full run."""
    return max(500, target // 5)


def default_workers() -> int:
    """One per processor, leaving one of many free for the learner."""
    return max(2, min(8, (os.cpu_count() or 2) - 1))


def held_back_races(limit: int | None = None) -> list[tuple[str, Path, list[dict]]]:
    """(condition, maze, edits), in a fixed order. `limit` mazes only, for tests."""
    held_back = split_mazes()[1][:limit]
    return [(condition, path,
             [] if condition == "unchanged" else edit_plan(random.Random(f"{SEED}-val-{path.name}")))
            for condition in CONDITIONS for path in held_back]


def race_all(model: Path, workers: Workers, should_stop: Callable[[], bool] = lambda: False,
             limit: int | None = None) -> dict[str, list[Trace]]:
    races = held_back_races(limit)
    for i, (_, maze, edits) in enumerate(races):
        workers.put("race", i, str(model), str(maze), edits)
    traces: list[Trace | None] = [None] * len(races)
    for _ in races:
        got = workers.get(should_stop)
        if got is None:
            raise Stopped
        traces[got[1]] = got[2]
    return {c: [t for (condition, *_), t in zip(races, traces) if condition == c] for c in CONDITIONS}


def export_policy(state: dict, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    network = networks()[0](4, 128)
    network.load_state_dict({name: value.cpu() for name, value in state.items()})
    # The authors' own attention: the model raced is the one the site would load.
    export_network(network.eval(), path)
    return path


def original(workers: Workers, should_stop: Callable[[], bool] = lambda: False,
             limit: int | None = None) -> dict[str, list[Trace]]:
    """The released weights on the same races."""
    cache = OUT / "original.json"
    if cache.exists():
        saved = json.loads(cache.read_text())
        return {c: [Trace(**{**t, "path": [tuple(p) for p in t["path"]]}) for t in saved[c]] for c in CONDITIONS}
    released = Learner(device="cpu").policy.state_dict()
    traces = race_all(export_policy(released, OUT / "policy-original.onnx"), workers, should_stop, limit)
    cache.write_text(json.dumps({c: [asdict(t) for t in traces[c]] for c in CONDITIONS}))
    return traces


def validate(tag: str, state: dict, workers: Workers, baseline: dict[str, list[Trace]],
             should_stop: Callable[[], bool] = lambda: False, limit: int | None = None) -> dict:
    """Export the policy weights in `state`, race them, write and return the report."""
    model = export_policy(state, OUT / f"policy-{tag}.onnx")
    traces = race_all(model, workers, should_stop, limit)
    report = {"tag": tag, "model": model.name}
    for condition in CONDITIONS:
        report[condition] = {
            **summarise(traces[condition]),
            "against_large": paired(baseline[condition], traces[condition]),
            "identical_to_large": sum(a == b for a, b in zip(baseline[condition], traces[condition])),
        }
    detail = {c: [{k: v for k, v in asdict(t).items() if k != "path"} for t in traces[c]] for c in CONDITIONS}
    (OUT / f"validation-{tag}.json").write_text(json.dumps({**report, "races": detail}, indent=1) + "\n")
    return report


def score(report: dict) -> tuple | None:
    """Lower is better; None if the unchanged routes got more than 5% longer."""
    def longer(condition: str) -> float | None:
        routes = report[condition]["against_large"]
        return None if routes["distance_after"] is None else routes["distance_after"] / routes["distance_before"]

    unchanged, changed = longer("unchanged"), longer("changed")
    if unchanged is None or changed is None or unchanged > DISTANCE_SLACK:
        return None
    return -report["changed"]["explored"], changed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", required=True)
    parser.add_argument("--checkpoint", default=str(RELEASED))
    parser.add_argument("--workers", type=int, default=default_workers())
    args = parser.parse_args()
    learner = Learner(device="cpu", checkpoint=args.checkpoint)
    workers = Workers(args.workers)
    try:
        report = validate(args.tag, learner.policy.state_dict(), workers, original(workers))
    finally:
        workers.close()
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
