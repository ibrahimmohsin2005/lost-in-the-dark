"""The 300 mazes' edits, fixed before any evaluation race and shared by every explorer.

Usage: python -m eval.edits   (writes eval/edits.json; run once)
Each maze gets training's edit plan (train.shift_env.edit_plan: 3 to 6 edits at
decisions 3 to 40, at random places), from a seed no training or validation race
used. `both` is that plan; `drop` and `smash` are the same times and places with
every edit of one kind, so the conditions differ only in what happens.
"""
import json
import random
from collections.abc import Sequence
from pathlib import Path

from train.shift_env import edit_plan

EVAL = Path(__file__).resolve().parent
EDITS = EVAL / "edits.json"
EVAL_IDS = EVAL / "eval_ids.json"
SEED = "2026-eval"
CONDITIONS = ("unchanged", "drop", "smash", "both")


def maze_names() -> list[str]:
    return json.loads(EVAL_IDS.read_text())["mazes"]


def make_edits(names: Sequence[str]) -> dict:
    plans = {}
    for name in names:
        both = edit_plan(random.Random(f"{SEED}-{name}"))
        plans[name] = {kind: [{**edit, "kind": kind} for edit in both] for kind in ("drop", "smash")}
        plans[name]["both"] = both
    return plans


def main() -> None:
    if EDITS.exists():
        raise SystemExit(f"{EDITS} exists: results already depend on it")
    plans = make_edits(maze_names())
    lines = [f"  {json.dumps(name)}: {json.dumps(plan, separators=(',', ':'))}" for name, plan in plans.items()]
    EDITS.write_text(f'{{"seed": {json.dumps(SEED)}, "mazes": {{\n' + ",\n".join(lines) + "\n}}\n")


if __name__ == "__main__":
    main()
