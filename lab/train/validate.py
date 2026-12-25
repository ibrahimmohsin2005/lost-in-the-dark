"""Race a version on the 200 held-back mazes, unchanged and changed.

Usage: python -m train.validate --tag before [--checkpoint PATH] [--workers 5]
The version is exported to ONNX and raced by darklab.robots.run_race, so this is
exactly what the site would run. Results go to train/out/validation-TAG.json and
are compared, maze by maze, with the released `large` model.
"""
import argparse
import json
import random
from dataclasses import asdict
from pathlib import Path

from darklab.export import export_network
from darklab.metrics import paired, summarise
from darklab.robots import MODELS, Trace
from train.learner import RELEASED, Learner, networks
from train.shift_env import LAB, SEED, edit_plan, split_mazes
from train.workers import Workers

OUT = LAB / "train" / "out"
CONDITIONS = ("unchanged", "changed")
# Best: fewest stuck changed races among versions whose unchanged routes are at
# most this much longer than the original's.
DISTANCE_SLACK = 1.05


def held_back_races() -> list[tuple[str, Path, list[dict]]]:
    """(condition, maze, edits), in a fixed order."""
    held_back = split_mazes()[1]
    return [(condition, path,
             [] if condition == "unchanged" else edit_plan(random.Random(f"{SEED}-val-{path.name}")))
            for condition in CONDITIONS for path in held_back]


def race_all(model: Path, workers: Workers) -> dict[str, list[Trace]]:
    races = held_back_races()
    for i, (_, maze, edits) in enumerate(races):
        workers.put("race", i, str(model), str(maze), edits)
    traces: list[Trace | None] = [None] * len(races)
    for _ in races:
        _, i, trace = workers.get()
        traces[i] = trace
    return {c: [t for (condition, *_), t in zip(races, traces) if condition == c] for c in CONDITIONS}


def original(workers: Workers) -> dict[str, list[Trace]]:
    """The shipped `large` model on the same races."""
    return race_all(MODELS / "large.onnx", workers)


def validate(tag: str, state: dict, workers: Workers, baseline: dict[str, list[Trace]]) -> dict:
    """Export the policy weights in `state`, race them, write and return the report."""
    OUT.mkdir(parents=True, exist_ok=True)
    network = networks()[0](4, 128)
    network.load_state_dict({name: value.cpu() for name, value in state.items()})
    model = OUT / f"policy-{tag}.onnx"
    export_network(network.eval(), model)
    traces = race_all(model, workers)
    report = {"tag": tag, "model": str(model)}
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
    unchanged = report["unchanged"]["against_large"]
    if unchanged["distance_after"] > DISTANCE_SLACK * unchanged["distance_before"]:
        return None
    changed = report["changed"]
    return changed["stuck"], changed["limit"], unchanged["distance_after"]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", required=True)
    parser.add_argument("--checkpoint", default=str(RELEASED))
    parser.add_argument("--workers", type=int, default=5)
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
