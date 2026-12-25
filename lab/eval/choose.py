"""Choose which kept version of `ours` to ship (rulings R31 and R32).

Usage: python -m eval.choose DIR [--min-utility N] [--workers 6]
The versions race with ours' minimum utility (darklab.robots) unless given one.
DIR holds the policy-ep*.onnx files a training run kept. Each is raced on the
200 held-back training mazes, unchanged and changed (validation's mixed plans),
under the mapped rule. Chosen: most changed mazes mapped, then the shortest
paired distance on changed mazes, among versions whose unchanged paired distance
is within 5% of the released `large` (at its own minimum of 5).
"""
import argparse
from pathlib import Path

from darklab import robots
from eval.held_back import pool, race_all
from eval.thresholds import BASE, SLACK, finished, paired_distance

CONDITIONS = ("unchanged", "mixed")


def choose(large: dict, versions: dict[str, dict]) -> str | None:
    """Each argument holds {condition: records} under the mapped rule."""
    allowed = [name for name, got in versions.items()
               if (paired_distance(large["unchanged"], got["unchanged"])["ratio"] or 9) <= SLACK]
    if not allowed:
        return None
    most = max(finished(versions[name]["mixed"]) for name in allowed)
    tied = [name for name in allowed if finished(versions[name]["mixed"]) == most]
    everyone = [large["mixed"], *(versions[name]["mixed"] for name in tied)]
    common = [i for i in range(len(large["mixed"])) if all(run[i]["end"] == "explored" for run in everyone)]
    return min(tied, key=lambda name: (sum(versions[name]["mixed"][i]["distance"] for i in common), name))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("dir", type=Path)
    parser.add_argument("--min-utility", type=int, default=robots.MIN_UTILITY["ours"])
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    models = sorted(args.dir.resolve().glob("policy-ep*.onnx"))
    if not models:
        parser.error(f"no policy-ep*.onnx in {args.dir}")
    with pool(args.workers) as workers:
        large = race_all(robots.MODELS / "large.onnx", BASE, workers, CONDITIONS)
        versions = {m.name: race_all(m, args.min_utility, workers, CONDITIONS) for m in models}
    print("| version | changed mapped /200 | changed strict /200 | unchanged mapped /200 | unchanged distance | "
          "changed distance (against large, mazes both mapped) |\n|---|---|---|---|---|---|")
    for name, got in {"large (released, 5)": large, **versions}.items():
        change = [paired_distance(large["mapped"][c], got["mapped"][c])["ratio"] for c in CONDITIONS]
        print(f"| {name} | {finished(got['mapped']['mixed'])} | {finished(got['strict']['mixed'])} | "
              f"{finished(got['mapped']['unchanged'])} | "
              + " | ".join("-" if r is None else f"{100 * (r - 1):+.1f}%" for r in change) + " |")
    best = choose(large["mapped"], {name: got["mapped"] for name, got in versions.items()})
    print(f"\nchosen: {best or 'none keeps the unchanged routes within 5% of large'}")


if __name__ == "__main__":
    main()
