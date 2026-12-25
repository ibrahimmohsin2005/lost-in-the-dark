"""Race explorers on the 300 evaluation mazes, then rebuild results.json.

Usage: python -m eval.run                the three published explorers and HDPlanner at 100 px
       python -m eval.run ours           only ours, on the same mazes and edits
       python -m eval.run ours --model PATH.onnx
Every explorer's races go to eval/results/ID.json; eval.summarise reads them all.
"""
import argparse
import datetime
import hashlib
import json
import multiprocessing
import os
import platform
import statistics
import subprocess
import time
from pathlib import Path

import numpy as np
import onnx

from darklab import robots
from darklab.grid import from_png
from eval.edits import CONDITIONS, EDITS, EVAL, maze_names
from eval.race import RULES, one_race
from eval.summarise import RESULTS, print_tables, write

REPO = EVAL.parents[1]
MAPS = EVAL.parent / "vendor" / "ariadne" / "DungeonMaps" / "test"
# id: (darklab's robot, sensor range in px, minimum utility if not the robot's own)
ROWS = {"ariadne": ("ariadne", 80, None), "large": ("large", 80, None),
        # large's released weights at ours' minimum: what the setting does without the training.
        "large4": ("large", 80, 4), "hdplanner": ("hdplanner", 80, None),
        "hdplanner100": ("hdplanner", 100, None), "ours": ("ours", 80, None)}
# ARiADNE first: the exposure check of every other row is matched to its races.
PUBLISHED = ("ariadne", "large", "large4", "hdplanner", "hdplanner100")
TIMING_MAZES = 30

_policies: dict = {}


def minimum(row: str, given: int | None = None) -> int | None:
    """The minimum utility a row races with (None: hdplanner has its own)."""
    robot, _, own = ROWS[row]
    return given or own or robots.MIN_UTILITY.get(robot)


def _policy(robot: str, model: str) -> robots.Policy:
    if model not in _policies:
        _policies[model] = robots.Policy(robot, model)
    return _policies[model]


def _race(job: tuple) -> tuple:
    row, rule, condition, name, edits, model, min_utility = job
    robot, sensor_px, _ = ROWS[row]
    record = one_race(robot, from_png(MAPS / name), edits, sensor_px, _policy(robot, model),
                      rule=rule, min_utility=min_utility)
    return rule, condition, {"maze": name, **record}


def decision_times(row: str, model: str, min_utility: int | None) -> tuple[float, float]:
    """Median ms of one whole decision (graph and network) and of the network
    alone, in this process, on unchanged mazes."""
    robot, sensor_px, _ = ROWS[row]
    building: list[float] = []
    network: list[float] = []

    def timed(function, into):
        def wrapper(*args, **kwargs):
            start = time.perf_counter()
            out = function(*args, **kwargs)
            into.append(1000 * (time.perf_counter() - start))
            return out
        return wrapper

    policy = robots.Policy(robot, model)
    policy.choose = timed(policy.choose, network)
    before = robots.build_uniform, robots.build_beacon
    uniform = before[0]
    if robot != "hdplanner":
        uniform = lambda belief, pos, visited, _: before[0](belief, pos, visited, min_utility)
    robots.build_uniform, robots.build_beacon = timed(uniform, building), timed(before[1], building)
    try:
        for name in maze_names()[:TIMING_MAZES]:
            robots.run_race(robot, from_png(MAPS / name), policy=policy, sensor_px=sensor_px)
    finally:
        robots.build_uniform, robots.build_beacon = before
    whole = [b + n for b, n in zip(building, network)]
    return statistics.median(whole), statistics.median(network)


def parameters(model: Path) -> int:
    """Weights in the ONNX file."""
    graph = onnx.load(str(model)).graph
    return sum(int(np.prod(t.dims)) for t in graph.initializer if t.data_type == onnx.TensorProto.FLOAT)


def _sha(*paths: Path) -> str:
    digest = hashlib.sha256()
    for path in paths:
        digest.update(path.read_bytes())
    return digest.hexdigest()


def now() -> str:
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def commit() -> str:
    def git(*args: str) -> str:
        return subprocess.run(["git", "-C", str(REPO), *args], capture_output=True, text=True, check=True).stdout.strip()

    dirty = git("status", "--porcelain", "--", "lab/darklab", "lab/train/shift_env.py", "lab/eval/*.py",
                "site/public/models")
    return git("rev-parse", "--short", "HEAD") + ("+dirty" if dirty else "")


def engine_meta(model: Path) -> dict:
    """What a set of races depends on."""
    return {"model_sha256": _sha(model), "edits_sha256": _sha(EDITS), "mazes_sha256": _sha(EVAL / "eval_ids.json"),
            "engine_sha256": _sha(*sorted((EVAL.parent / "darklab").glob("*.py")), EVAL / "race.py")}


def race_jobs(pool, jobs: list, label: str) -> dict:
    """{rule: {condition: [record]}} of the jobs, which come in that order."""
    races: dict = {}
    start = time.time()
    for i, (rule, condition, record) in enumerate(pool.imap(_race, jobs, chunksize=4), 1):
        races.setdefault(rule, {}).setdefault(condition, []).append(record)
        if i % 200 == 0:
            print(f"{label}: {i}/{len(jobs)} races, {time.time() - start:.0f} s", flush=True)
    return races


def run(row: str, model: Path, pool, min_utility: int | None = None) -> None:
    plans = json.loads(EDITS.read_text())["mazes"]
    min_utility = minimum(row, min_utility)
    override = None if ROWS[row][0] == "hdplanner" else min_utility
    jobs = [(row, rule, c, name, [] if c == "unchanged" else plans[name][c], str(model), override)
            for rule in RULES for c in CONDITIONS for name in maze_names()]
    start = time.time()
    races = race_jobs(pool, jobs, row)
    seconds = round(time.time() - start)
    decision_ms, network_ms = decision_times(row, str(model), min_utility)
    stamp, at = now(), commit()
    meta = {
        "commit": at, "date": stamp,
        "machine": f"{platform.system()} {platform.machine()}, {os.cpu_count()} cores, Python onnxruntime, 1 thread",
        "sensor_px": ROWS[row][1], "size_mb": round(model.stat().st_size / 1e6, 2),
        "params": parameters(model), "decision_ms": round(decision_ms, 2), "network_ms": round(network_ms, 2),
        "timed_date": stamp, "timed_commit": at, **engine_meta(model),
        "min_utility": min_utility, "seconds": seconds,
    }
    save(row, meta, races)


def save(row: str, meta: dict, races: dict, folder: Path | None = None) -> None:
    """One race per line, so a rerun's differences can be read."""
    def listed(by_condition: dict) -> str:
        return ",\n".join(f"  {json.dumps(c)}: [\n" + ",\n".join("   " + json.dumps(r) for r in by_condition[c])
                          + "\n  ]" for c in CONDITIONS if c in by_condition)

    body = ",\n".join(f" {json.dumps(rule)}: {{\n{listed(races[rule])}\n }}" for rule in RULES)
    folder = folder or RESULTS
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{row}.json").write_text(f'{{"meta": {json.dumps(meta)},\n "rules": {{\n{body}\n }}}}\n')


def retime(row: str, model: Path) -> None:
    """Measure the decision times again (on a quiet machine); no race changes."""
    saved = json.loads((RESULTS / f"{row}.json").read_text())
    if saved["meta"]["model_sha256"] != _sha(model):
        raise SystemExit(f"{row}: {model} is not the model that was raced")
    decision_ms, network_ms = decision_times(row, str(model), saved["meta"]["min_utility"])
    saved["meta"].update(decision_ms=round(decision_ms, 2), network_ms=round(network_ms, 2),
                         timed_date=now(), timed_commit=commit(), load_average=round(os.getloadavg()[0], 1))
    save(row, saved["meta"], saved["rules"])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("rows", nargs="*", metavar="explorer",
                        help=f"any of {', '.join(ROWS)}; default: {', '.join(PUBLISHED)}")
    parser.add_argument("--model", type=Path, help="with a single explorer: the ONNX file to race")
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--min-utility", type=int, help="ours only: its minimum frontier count, if not 5")
    parser.add_argument("--retime", action="store_true", help="only measure the decision times again")
    args = parser.parse_args()
    rows = args.rows or list(PUBLISHED)
    if set(rows) - set(ROWS):
        parser.error(f"unknown explorer: {', '.join(sorted(set(rows) - set(ROWS)))}")
    if args.model and len(rows) != 1:
        parser.error("--model needs exactly one explorer")
    if args.min_utility is not None and rows != ["ours"]:
        parser.error("--min-utility is for ours alone")
    models = {row: (args.model or robots.MODELS / f"{ROWS[row][0]}.onnx").resolve() for row in rows}
    missing = [str(m) for m in models.values() if not m.exists()]
    if missing:
        parser.error(f"no model: {', '.join(missing)}")
    if args.retime:
        for row in rows:
            retime(row, models[row])
    else:
        from eval.exposure import check  # it imports this module
        with multiprocessing.get_context("spawn").Pool(args.workers, initializer=os.nice, initargs=(10,)) as pool:
            for row in rows:
                run(row, models[row], pool, args.min_utility)
                if row != "ariadne":
                    check(row, models[row], pool)
            if "ariadne" in rows:  # its races changed or not, the others must be matched to them
                for path in sorted(RESULTS.glob("*.json")):
                    if path.stem != "ariadne" and path.stem not in rows:
                        check(path.stem, (robots.MODELS / f"{ROWS[path.stem][0]}.onnx").resolve(), pool)
    print_tables(write())


if __name__ == "__main__":
    main()
