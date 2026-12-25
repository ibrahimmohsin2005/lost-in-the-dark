"""Show that the current engine code gives a published row's records again.

Usage: python -m eval.verify [explorer ...] [--mazes 30] [--workers 5]
A seeded sample of mazes is raced again in all four conditions under both rules
and every field of every record is compared. A row with no difference is entered
in eval/verified.json, which lets results.json hold it beside rows raced on the
newer code; the row keeps the commit it was really raced at. With --full FILE the
records of a complete re-race already made are compared instead.
"""
import argparse
import json
import multiprocessing
import os
import random
from pathlib import Path

from darklab import robots
from eval.edits import CONDITIONS, EDITS, maze_names
from eval.race import RULES
from eval.run import ROWS, commit, engine_meta, now, race_jobs
from eval.summarise import RESULTS, VERIFIED, races_digest

SEED = "2026-verify"


def sample(row: str, count: int) -> list[str]:
    return sorted(random.Random(f"{SEED}-{row}").sample(maze_names(), count))


def compare(published: dict, again: dict) -> tuple[int, list]:
    """(records compared, [(rule, condition, maze) that differ]), over `again`."""
    compared, differing = 0, []
    for rule, by_condition in again.items():
        for condition, records in by_condition.items():
            was = {r["maze"]: r for r in published[rule][condition]}
            for record in records:
                compared += 1
                if record != was[record["maze"]]:
                    differing.append((rule, condition, record["maze"]))
    return compared, differing


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("rows", nargs="+", choices=list(ROWS))
    parser.add_argument("--mazes", type=int, default=30)
    parser.add_argument("--full", type=Path, help="one explorer: records of a complete re-race to compare")
    parser.add_argument("--workers", type=int, default=5)
    args = parser.parse_args()
    if args.full and len(args.rows) != 1:
        parser.error("--full needs exactly one explorer")
    saved = json.loads(VERIFIED.read_text()) if VERIFIED.exists() else {"rows": {}}
    plans = json.loads(EDITS.read_text())["mazes"]
    for row in args.rows:
        published = json.loads((RESULTS / f"{row}.json").read_text())
        model = robots.MODELS / f"{ROWS[row][0]}.onnx"
        current = engine_meta(model)
        for key in ("model_sha256", "edits_sha256", "mazes_sha256"):
            if published["meta"][key] != current[key]:
                raise SystemExit(f"{row}: another {key}; this cannot be verified, race it again")
        if saved.get("engine_sha256") != current["engine_sha256"]:
            saved = {"engine_sha256": current["engine_sha256"], "rows": {}}
        if args.full:
            made = json.loads(args.full.read_text())
            if made["meta"]["engine_sha256"] != current["engine_sha256"]:
                raise SystemExit("those records were not raced on the current engine")
            again, how, at = made["rules"], "full re-race", made["meta"]["commit"]
        else:
            override = None if ROWS[row][0] == "hdplanner" else published["meta"]["min_utility"]
            jobs = [(row, rule, c, name, [] if c == "unchanged" else plans[name][c], str(model), override)
                    for rule in RULES for c in CONDITIONS for name in sample(row, args.mazes)]
            with multiprocessing.get_context("spawn").Pool(args.workers, initializer=os.nice, initargs=(10,)) as pool:
                again = race_jobs(pool, jobs, f"{row} verify")
            how, at = f"sample seeded {SEED}-{row}", commit()
        compared, differing = compare(published["rules"], again)
        print(f"{row}: {compared} records compared, {len(differing)} differ {differing[:10]}")
        saved["rows"][row] = {
            "how": how, "mazes": len(again[RULES[0]][CONDITIONS[0]]), "compared": compared,
            "differing": len(differing), "commit": at, "date": now(),
            "raced_engine_sha256": published["meta"]["engine_sha256"], "races_sha256": races_digest(published),
        }
        VERIFIED.write_text(json.dumps(saved, indent=1) + "\n")


if __name__ == "__main__":
    main()
