"""Turn the raw races in eval/results/ into site/public/data/results.json.

Usage: python -m eval.summarise

Explored, and each other way a race can end, is a share of all 300 races with a
95% Wilson interval. Distance is compared only on mazes that every explorer in
the table fully explored in that condition, so stopping early cannot shorten
anyone's mean. Differences between two explorers are paired, maze by maze, with a
95% bootstrap interval (seeded); `clear` means the interval leaves zero out.
No correction is made for the number of comparisons.
"""
import json
import math
import statistics
from collections import Counter
from itertools import combinations
from pathlib import Path

import numpy as np

EVAL = Path(__file__).resolve().parent
RESULTS = EVAL / "results"
CLAIMS = EVAL / "claims.json"
OUT = EVAL.parents[1] / "site" / "public" / "data" / "results.json"
ORDER = ("ariadne", "large", "hdplanner", "hdplanner100", "ours")
CONDITIONS = ("unchanged", "drop", "smash", "both")
ENDS = ("explored", "stopped", "trapped", "stuck", "limit")
SAMPLES, SEED = 10000, 2026
SAME = ("edits_sha256", "mazes_sha256", "engine_sha256")
RULES = ("mapped", "strict")  # as eval.race has them
RULE_TEXT = {
    "mapped": "at most 250 pixels unseen of the largest region that holds any of the start's, not counting "
              "rubble (wall that was smashed and is still open); added after the first results",
    "strict": "at most 250 pixels unseen of the largest region that holds any of the start's",
}


def wilson(count: int, n: int, z: float = 1.959964) -> tuple[float, float]:
    p, z2 = count / n, z * z
    centre = (p + z2 / (2 * n)) / (1 + z2 / n)
    half = z * math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / (1 + z2 / n)
    return max(0.0, centre - half), min(1.0, centre + half)


def bootstrap(differences: list[float]) -> tuple[float, float]:
    """95% percentile interval of the mean of paired differences."""
    values = np.asarray(differences, dtype=float)
    draws = np.random.default_rng(SEED).integers(0, len(values), (SAMPLES, len(values)))
    low, high = np.quantile(values[draws].mean(axis=1), [0.025, 0.975])
    return float(low), float(high)


def _difference(values: list[float]) -> dict:
    if not values:
        return {"diff": None, "ci": None, "n": 0, "clear": False}
    low, high = bootstrap(values)
    return {"diff": sum(values) / len(values), "ci": [low, high], "n": len(values), "clear": low > 0 or high < 0}


def _share(count: int, n: int) -> dict:
    return {"count": count, "share": count / n, "ci": list(wilson(count, n))}


def _mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def _rule(rows: dict[str, dict], ids: list[str], rule: str) -> tuple[dict, dict]:
    """(by explorer, pairs by condition) under one finish rule."""
    races = {robot: {c: {r["maze"]: r for r in rows[robot]["rules"][rule][c]} for c in CONDITIONS} for robot in ids}
    mazes = list(races[ids[0]]["unchanged"])
    common = {c: [m for m in mazes if all(races[r][c][m]["end"] == "explored" for r in ids)] for c in CONDITIONS}

    robots = {}
    for robot in ids:
        conditions, why, detail = {}, {}, {}
        for c in CONDITIONS:
            got = [races[robot][c][m] for m in mazes]
            n = len(got)
            ends = Counter(r["end"] for r in got)
            own = [m for m in mazes if races[robot][c][m]["end"] == races[robot]["unchanged"][m]["end"] == "explored"]
            conditions[c] = {
                "n": n,
                **{end: _share(ends[end], n) for end in ENDS},
                "everStuck": _share(sum(r["stuck_at"] is not None for r in got), n),
                "area": _mean([r["area"] for r in got]),
                "coverage": _mean([r["coverage"] for r in got]),
                "refused": sum(r["refused"] for r in got),
                "steps": _mean([r["steps"] for r in got]),
                "distance": {"mean": _mean([races[robot][c][m]["distance"] for m in common[c]]), "n": len(common[c])},
                "vsUnchanged": None if c == "unchanged" else _difference(
                    [races[robot][c][m]["distance"] - races[robot]["unchanged"][m]["distance"] for m in own]),
                "edits": {
                    "due": _mean([r["edits_due"] for r in got]),
                    "changed": _mean([r["edits_changed"] for r in got]),
                    "skippedNearExplorer": sum(r["edits_skipped"] for r in got),
                    "racesChanged": sum(r["edits_changed"] > 0 for r in got),
                },
                "plainRuleWouldHaveWon": sum(r["plain_would_win"] for r in got),
            }
            why[c] = dict(Counter(r["why"] for r in got if r["why"]))
            detail[c] = {kind: {
                "n": why[c][kind],
                "medianUnseenPx": statistics.median(r["unseen_px"] for r in got if r["why"] == kind),
                "onlyRubbleUnseen": sum(r["why"] == kind and r["unseen_beyond_rubble_px"] <= 250 for r in got),
                "withFrontierInView": sum(r["why"] == kind and r["best_frontiers"] > 0 for r in got),
            } for kind in why[c]}
        robots[robot] = {"conditions": conditions, "stoppedWhy": why, "stoppedDetail": detail}

    pairs = {c: [{
        "a": a, "b": b,
        "distance": _difference([races[a][c][m]["distance"] - races[b][c][m]["distance"] for m in common[c]]),
        "explored": _difference([float(races[a][c][m]["end"] == "explored") - (races[b][c][m]["end"] == "explored")
                                 for m in mazes]),
    } for a, b in combinations(ids, 2)] for c in CONDITIONS}

    return robots, pairs


def summarise(rows: dict[str, dict], claims: list | None = None) -> dict:
    """`rows` maps explorer id to {meta, rules: {rule: {condition: [race]}}}."""
    ids = [robot for robot in ORDER if robot in rows]
    for key in SAME:
        if len({rows[robot]["meta"][key] for robot in ids}) > 1:
            raise ValueError(f"explorers were not raced on the same {key}: rerun the older ones")
    by_rule = {rule: _rule(rows, ids, rule) for rule in RULES}
    robots = {}
    for robot in ids:
        meta = rows[robot]["meta"]
        robots[robot] = {
            "sensorPx": meta["sensor_px"], "sizeMB": meta["size_mb"], "params": meta["params"],
            "decisionMs": meta["decision_ms"], "networkMs": meta["network_ms"],
            "modelSha256": meta["model_sha256"], "minUtility": meta.get("min_utility"),
            "date": meta["date"], "commit": meta["commit"],
            **{rule: by_rule[rule][0][robot] for rule in RULES},
        }
    latest = max((rows[robot]["meta"] for robot in ids), key=lambda meta: meta["date"])
    return {
        "meta": {"mazes": len(rows[ids[0]]["rules"]["mapped"]["unchanged"]), "date": latest["date"],
                 "commit": latest["commit"], "machine": latest.get("machine"), "conditions": list(CONDITIONS),
                 "distanceUnit": "px (640 x 480 maze, 16 px per cell)", "mainRule": RULES[0],
                 "rules": RULE_TEXT, "moveLimit": 128, "bootstrap": {"samples": SAMPLES, "seed": SEED},
                 "editsSha256": latest["edits_sha256"]},
        "robots": robots,
        "pairs": {rule: by_rule[rule][1] for rule in RULES},
        "claims": claims or [],
    }


def write(results: Path = RESULTS, out: Path = OUT) -> dict:
    rows = {path.stem: json.loads(path.read_text()) for path in sorted(results.glob("*.json"))}
    unknown = sorted(set(rows) - set(ORDER))
    if unknown:
        raise ValueError(f"unknown explorer in {results}: {unknown}")
    report = summarise(rows, json.loads(CLAIMS.read_text()))
    out.write_text(json.dumps(report, indent=1) + "\n")
    return report


def table(report: dict, rule: str = "mapped") -> str:
    """One rule's table, as Markdown."""
    def pct(cell: dict) -> str:
        return f"{100 * cell['share']:.1f} ({100 * cell['ci'][0]:.1f}-{100 * cell['ci'][1]:.1f})"

    lines = ["| condition | explorer | explored % (95% CI) | stopped | trapped | stuck | limit | "
             "distance px, common mazes (n) |", "|---|---|---|---|---|---|---|---|"]
    for c in CONDITIONS:
        for robot, data in report["robots"].items():
            cell = data[rule]["conditions"][c]
            mean = cell["distance"]["mean"]
            lines.append(f"| {c} | {robot} | {pct(cell['explored'])} | "
                         + " | ".join(str(cell[end]["count"]) for end in ENDS[1:])
                         + f" | {'-' if mean is None else f'{mean:.0f}'} ({cell['distance']['n']}) |")
    return "\n".join(lines)


def print_tables(report: dict) -> None:
    for rule in RULES:
        print(f"\n{rule}\n{table(report, rule)}")


if __name__ == "__main__":
    print_tables(write())
