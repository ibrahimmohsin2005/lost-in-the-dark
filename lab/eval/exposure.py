"""The same changes for everyone: a check beside the published rows.

Changes are timed by decision number and stop when a race ends, so an explorer
that takes more, shorter decisions meets more of them. Here every row other than
ARiADNE's races again with only the edits that were due by ARiADNE's last decision
on the same maze, under the same rule and condition. (An explorer that finishes
sooner than ARiADNE still meets fewer: nothing can be given to a finished race.)

Usage: python -m eval.exposure [explorer ...] [--workers 5]
eval.run does this for every row it races. Records: eval/results/exposure/ID.json.
"""
import argparse
import json
import multiprocessing
import os
from pathlib import Path

from darklab import robots
from eval.edits import CONDITIONS, EDITS, maze_names
from eval.race import RULES
from eval.run import ROWS, commit, engine_meta, minimum, now, race_jobs, save
from eval.summarise import RESULTS, VERIFIED, engine_of, print_tables, races_digest, write

CHANGED = CONDITIONS[1:]  # unchanged has nothing to match
OUT = RESULTS / "exposure"


def matched_edits(edits: list[dict], ariadne: dict) -> list[dict]:
    """The edits due by the last decision of ARiADNE's record."""
    return [edit for edit in edits if edit["step"] <= ariadne["steps"]]


def check(row: str, model: Path, pool) -> None:
    verified = json.loads(VERIFIED.read_text()) if VERIFIED.exists() else None
    raced = json.loads((RESULTS / f"{row}.json").read_text())
    published = {**raced["meta"], "engine_sha256": engine_of(row, raced, verified)}
    ariadne = json.loads((RESULTS / "ariadne.json").read_text())
    meta = engine_meta(model)
    for key, value in meta.items():
        if published[key] != value:
            raise SystemExit(f"{row}: its published races were raced on another {key}")
    if engine_of("ariadne", ariadne, verified) != meta["engine_sha256"]:
        raise SystemExit("ARiADNE was raced on another engine: run it again first")
    plans = json.loads(EDITS.read_text())["mazes"]
    last = {rule: {c: {r["maze"]: r for r in ariadne["rules"][rule][c]} for c in CHANGED} for rule in RULES}
    override = None if ROWS[row][0] == "hdplanner" else published["min_utility"]
    jobs = [(row, rule, c, name, matched_edits(plans[name][c], last[rule][c][name]), str(model), override)
            for rule in RULES for c in CHANGED for name in maze_names()]
    save(row, {**meta, "commit": commit(), "date": now(), "min_utility": minimum(row, published["min_utility"]),
               "ariadne_sha256": races_digest(ariadne)}, race_jobs(pool, jobs, f"{row} matched"), OUT)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("rows", nargs="*", metavar="explorer", help="default: every raced row but ARiADNE")
    parser.add_argument("--model", type=Path, help="with a single explorer: the ONNX file it raced with")
    parser.add_argument("--workers", type=int, default=5)
    args = parser.parse_args()
    rows = args.rows or sorted(p.stem for p in RESULTS.glob("*.json") if p.stem != "ariadne")
    if set(rows) - set(ROWS) or "ariadne" in rows:
        parser.error("any explorer but ariadne")
    if args.model and len(rows) != 1:
        parser.error("--model needs exactly one explorer")
    with multiprocessing.get_context("spawn").Pool(args.workers, initializer=os.nice, initargs=(10,)) as pool:
        for row in rows:
            check(row, (args.model or robots.MODELS / f"{ROWS[row][0]}.onnx").resolve(), pool)
    print_tables(write())


if __name__ == "__main__":
    main()
