"""How low a minimum utility serves an explorer, on the held-back training mazes.

Usage: python -m eval.thresholds [--model PATH.onnx] [--values 5 4 3 2 1] [--workers 6]
The minimum is the number of frontier points a graph point must see to count
(`large` and `ours`: 5). It is passed to the graph builder for these races only;
nothing of the site or the engine changes. Results: eval/thresholds/NAME.json.

The recommendation, fixed before the races were run: the value with most mazes
mapped over the drop and mixed plans together, among values whose unchanged
paired distance is no more than 5% longer than at 5; ties go to the value
closest to 5.
"""
import argparse
import json
from collections import Counter
from pathlib import Path

from darklab import robots
from eval.held_back import CONDITIONS, pool, race_all
from eval.race import RULES
from eval.summarise import _difference

OUT = Path(__file__).resolve().parent / "thresholds"
BASE = 5
SLACK = 1.05


def paired_distance(base: list[dict], other: list[dict]) -> dict:
    """Over the mazes both finished: the mean difference and the ratio of means."""
    both = [(b["distance"], o["distance"]) for b, o in zip(base, other) if b["end"] == o["end"] == "explored"]
    ratio = sum(o for _, o in both) / sum(b for b, _ in both) if both else None
    return {**_difference([o - b for b, o in both]), "ratio": ratio}


def finished(records: list[dict]) -> int:
    return sum(r["end"] == "explored" for r in records)


def recommend(by_value: dict) -> int:
    """`by_value` maps minimum to {condition: records} under the mapped rule."""
    base = by_value[BASE]
    allowed = [v for v, got in by_value.items()
               if v == BASE or (paired_distance(base["unchanged"], got["unchanged"])["ratio"] or 9) <= SLACK]
    return max(allowed, key=lambda v: (finished(by_value[v]["drop"]) + finished(by_value[v]["mixed"]),
                                       -abs(v - BASE), v))


def table(results: dict) -> str:
    lines = ["| min | condition | mapped /200 | strict /200 | stopped, stuck, limit, trapped (mapped) | "
             "distance against 5, px (mapped, n) |", "|---|---|---|---|---|---|"]
    for value, rules in results.items():
        for c in CONDITIONS:
            got = rules["mapped"][c]
            ends = Counter(r["end"] for r in got)
            d = paired_distance(results[BASE]["mapped"][c], got)
            change = "-" if value == BASE else (
                f"{d['diff']:+.1f} [{d['ci'][0]:+.1f}, {d['ci'][1]:+.1f}] ({100 * (d['ratio'] - 1):+.1f}%, {d['n']})")
            lines.append(f"| {value} | {c} | {finished(got)} | {finished(rules['strict'][c])} | "
                         f"{ends['stopped']}, {ends['stuck']}, {ends['limit']}, {ends['trapped']} | {change} |")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, default=robots.MODELS / "large.onnx")
    parser.add_argument("--values", type=int, nargs="+", default=[5, 4, 3, 2, 1])
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    model = args.model.resolve()
    if not model.exists():
        parser.error(f"no model: {model}")
    values = [BASE, *[v for v in args.values if v != BASE]]
    results = {}
    with pool(args.workers) as workers:
        for value in values:
            results[value] = race_all(model, value, workers)
            print(f"minimum {value} done", flush=True)
    best = recommend({v: r["mapped"] for v, r in results.items()})
    OUT.mkdir(exist_ok=True)
    out = OUT / f"{model.stem}.json"
    out.write_text(json.dumps({"model": model.name, "recommended": best,
                               "races": {str(v): r for v, r in results.items()}}) + "\n")
    print(table(results))
    print(f"\nrecommended minimum: {best}\nwritten: {out}")


if __name__ == "__main__":
    main()
