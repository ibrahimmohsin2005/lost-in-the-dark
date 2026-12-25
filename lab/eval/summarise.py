"""Turn the raw races in eval/results/ into site/public/data/results.json.

Usage: python -m eval.summarise

Explored, and each other way a race can end, is a share of all 300 races with a
95% Wilson interval. Distance is compared only on mazes that every explorer in
the table fully explored in that condition, so stopping early cannot shorten
anyone's mean. Differences between two explorers are paired, maze by maze, with a
95% bootstrap interval (seeded); `clear` means the interval leaves zero out.
No correction is made for the number of comparisons.
"""
import hashlib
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
VERIFIED = EVAL / "verified.json"
OUT = EVAL.parents[1] / "site" / "public" / "data" / "results.json"
ORDER = ("ariadne", "large", "large4", "hdplanner", "hdplanner100", "ours")
NAMES = {"ariadne": "ARiADNE", "large": "Large-Scale", "large4": "Large-Scale, minimum 4",
         "hdplanner": "HDPlanner", "hdplanner100": "HDPlanner, 100 px sensor", "ours": "Ours"}
# A setting check, not one of the explorers compared: it does not narrow the set
# of mazes their mean distances are taken over.
SIDE_ROWS = ("large4",)
CONDITIONS = ("unchanged", "drop", "smash", "both")
ENDS = ("explored", "stopped", "trapped", "stuck", "limit")
SAMPLES, SEED = 10000, 2026
SAME = ("edits_sha256", "mazes_sha256", "engine_sha256")
RULES = ("mapped", "strict")  # as eval.race has them
RULE_TEXT = {
    "mapped": "at most 250 pixels unseen of the largest region that holds any of the start's, not counting "
              "rubble (any pixel that has been wall, drawn or dropped, was smashed and is still open, so also "
              "floor dropped on and smashed again); added after the first results",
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


def _common(races: dict, ids: list[str], mazes: list[str], condition: str) -> list[str]:
    """The mazes every one of `ids` fully explored."""
    return [m for m in mazes if all(races[r][condition][m]["end"] == "explored" for r in ids)]


def _pair(races: dict, ids: list[str], mazes: list[str], c: str, a: str, b: str) -> dict:
    """a minus b, on the mazes that a, b and every compared explorer explored."""
    used = _common(races, [r for r in ids if r not in SIDE_ROWS or r in (a, b)], mazes, c)
    return {
        "a": a, "b": b,
        "distance": _difference([races[a][c][m]["distance"] - races[b][c][m]["distance"] for m in used]),
        "explored": _difference([float(races[a][c][m]["end"] == "explored") - (races[b][c][m]["end"] == "explored")
                                 for m in mazes]),
    }


# Where a difference not matched for exposure may not be called clear: the extra
# smashes a slower explorer meets move these (task 14 review, C1).
NEEDS_MATCH = {("strict", "smash"), ("strict", "both")}


def _unchecked(pair: dict, rule: str, condition: str) -> None:
    for metric in ("distance", "explored"):
        was = pair[metric]
        was["checked"] = False
        if (rule, condition) in NEEDS_MATCH:
            was["supported"] = was["clear"] = False


def _support(published: dict, matched: dict) -> None:
    """A clear difference stays clear only if the matched check is clear the same way."""
    for metric in ("distance", "explored"):
        was, now = published[metric], matched[metric]
        was["checked"] = True
        was["supported"] = not was["clear"] or (now["clear"] and (now["diff"] > 0) == (was["diff"] > 0))
        was["clear"] = was["clear"] and was["supported"]


def _indexed(by_condition: dict) -> dict:
    return {c: {r["maze"]: r for r in races} for c, races in by_condition.items()}


def _exposure(rows: dict[str, dict], ids: list[str], rule: str, pairs: dict) -> dict:
    """The block of matched results under one rule; marks every pair of `pairs`."""
    checked = [r for r in ids if r == "ariadne" or "exposure" in rows[r]]
    races = {robot: _indexed({**rows[robot]["rules"][rule], **rows[robot].get("exposure", {}).get(rule, {})})
             for robot in checked}
    mazes = list(races["ariadne"]["unchanged"])
    block = {}
    for c in CONDITIONS[1:]:
        for pair in pairs[c]:
            if pair["a"] in checked and pair["b"] in checked:
                _support(pair, _pair(races, checked, mazes, c, pair["a"], pair["b"]))
            else:
                _unchecked(pair, rule, c)
        block[c] = {}
        for robot in checked:
            got = [races[robot][c][m] for m in mazes]
            ends = Counter(r["end"] for r in got)
            versus = None
            if robot != "ariadne":
                versus = _pair(races, [robot, "ariadne"], mazes, c, robot, "ariadne")
                versus = {metric: versus[metric] for metric in ("explored", "distance")}
            block[c][robot] = {
                "n": len(got), **{end: _share(ends[end], len(got)) for end in ENDS},
                "edits": {"due": _mean([r["edits_due"] for r in got]),
                          "changed": _mean([r["edits_changed"] for r in got])},
                "vsAriadne": versus,
            }
    for pair in pairs["unchanged"]:  # no changes to match
        for metric in ("distance", "explored"):
            pair[metric]["supported"] = pair[metric]["checked"] = True
    return block


def _distance(races: dict, common: list[str]) -> dict:
    used = [m for m in common if races[m]["end"] == "explored"]  # a side row may miss some
    return {"mean": _mean([races[m]["distance"] for m in used]), "n": len(used)}


def _rule(rows: dict[str, dict], ids: list[str], rule: str) -> tuple[dict, dict]:
    """(by explorer, pairs by condition) under one finish rule."""
    races = {robot: {c: {r["maze"]: r for r in rows[robot]["rules"][rule][c]} for c in CONDITIONS} for robot in ids}
    mazes = list(races[ids[0]]["unchanged"])
    compared = [r for r in ids if r not in SIDE_ROWS]
    common = {c: _common(races, compared, mazes, c) for c in CONDITIONS}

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
                "distance": _distance(races[robot][c], common[c]),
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

    pairs = {c: [_pair(races, ids, mazes, c, a, b) for a, b in combinations(ids, 2)] for c in CONDITIONS}
    return robots, pairs


def engine_of(robot: str, row: dict, verified: dict | None) -> str:
    """The engine code a row's records stand for: what raced them, or newer code
    that a recorded check (eval.verify) showed to give the very same records."""
    entry = (verified or {}).get("rows", {}).get(robot)
    if (entry and entry["differing"] == 0 and entry["compared"] > 0
            and entry["raced_engine_sha256"] == row["meta"]["engine_sha256"]
            and entry["races_sha256"] == races_digest(row)):
        return verified["engine_sha256"]
    return row["meta"]["engine_sha256"]


def summarise(rows: dict[str, dict], claims: list | None = None, verified: dict | None = None) -> dict:
    """`rows` maps explorer id to {meta, rules: {rule: {condition: [race]}}}."""
    ids = [robot for robot in ORDER if robot in rows]
    for key in SAME:
        if len({engine_of(r, rows[r], verified) if key == "engine_sha256" else rows[r]["meta"][key]
                for r in ids}) > 1:
            raise ValueError(f"explorers were not raced on the same {key}: rerun the older ones")
    by_rule = {rule: _rule(rows, ids, rule) for rule in RULES}
    matched = None
    if "ariadne" in ids and any("exposure" in rows[r] for r in ids):
        matched = {
            "rows": [r for r in ids if r == "ariadne" or "exposure" in rows[r]],
            "description": "The rows listed raced again with only the changes that were due by ARiADNE's last "
                           "decision on the same maze (same rule and condition). A published difference in `pairs` "
                           "that is not clear the same way here has supported: false and clear: false. A pair "
                           "with a row not listed has checked: false; under strict smash and both it is then "
                           "also supported: false and clear: false.",
            **{rule: _exposure(rows, ids, rule, by_rule[rule][1]) for rule in RULES},
        }
    robots = {}
    for robot in ids:
        meta = rows[robot]["meta"]
        robots[robot] = {
            "name": NAMES[robot],
            # When the decision times were measured; null where a later measurement did not record it.
            "timed": {"date": meta.get("timed_date"), "commit": meta.get("timed_commit")},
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
                 "rules": RULE_TEXT,
                 **({"verification": verified} if verified else {}),
                 "decisionNote": "Decision times vary about twofold between repeats on a shared laptop; "
                                 "do not rank explorers by them.", "moveLimit": 128, "bootstrap": {"samples": SAMPLES, "seed": SEED},
                 "editsSha256": latest["edits_sha256"]},
        "robots": robots,
        "pairs": {rule: by_rule[rule][1] for rule in RULES},
        **({"exposureMatched": matched} if matched else {}),
        "claims": claims or [],
    }


def races_digest(row: dict) -> str:
    """Identifies ARiADNE's races, on which the exposure check depends."""
    return hashlib.sha256(json.dumps(row["rules"], sort_keys=True).encode()).hexdigest()


def write(results: Path = RESULTS, out: Path = OUT, verification: Path = VERIFIED) -> dict:
    rows = {path.stem: json.loads(path.read_text()) for path in sorted(results.glob("*.json"))}
    unknown = sorted(set(rows) - set(ORDER))
    if unknown:
        raise ValueError(f"unknown explorer in {results}: {unknown}")
    verified = json.loads(verification.read_text()) if verification.exists() else None
    for robot, row in rows.items():
        path = results / "exposure" / f"{robot}.json"
        if robot == "ariadne" or not path.exists():
            continue  # its pairs are marked not checked
        check = json.loads(path.read_text())
        for key in SAME:
            own = engine_of(robot, row, verified) if key == "engine_sha256" else row["meta"][key]
            if check["meta"][key] != own:
                raise ValueError(f"{robot}: its exposure check was raced on another {key}")
        if check["meta"]["model_sha256"] != row["meta"]["model_sha256"]:
            raise ValueError(f"{robot}: its exposure check was raced with another model")
        if check["meta"]["ariadne_sha256"] != races_digest(rows["ariadne"]):
            raise ValueError(f"{robot}: its exposure check matched other ARiADNE races")
        row["exposure"] = check["rules"]
    report = summarise(rows, json.loads(CLAIMS.read_text()), verified)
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
