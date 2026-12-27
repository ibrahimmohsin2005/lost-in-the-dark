"""Write the races the TypeScript engine must reproduce move for move.

Usage: python -m darklab.fixtures [robot ...]
One file per robot, site/tests/fixtures/parity-{id}.json. Every maze is from the
authors' `train` folder, never an evaluation one. 25 races run unchanged and 25
with edits before decisions 4, 8, 12 and 16. `graphs` holds [nodes, edges,
utility sum, number of moves, the moves...] of every graph built, the one that
ended the race included; for HDPlanner the beacons follow.

None of those 50 makes an explorer wait, so `extra` holds a few races with edits
before every fourth decision that do, and that then move again. No race found
with a real policy refuses a move; the TypeScript tests cover that with their own.
"""
import json
import random
import sys
from pathlib import Path

from darklab import robots
from darklab.grid import COLS, ROWS, Maze, encode, from_png

LAB = Path(__file__).resolve().parents[1]
TRAIN = LAB / "vendor" / "ariadne" / "DungeonMaps" / "train"
OUT = LAB.parent / "site" / "tests" / "fixtures"
ROBOTS = ("ariadne", "large", "hdplanner", "ours")
SEED = 2026
RACES = 50  # the second half has edits
EDIT_STEPS = (4, 8, 12, 16)
EDITS_PER_STEP = 3
EXTRA_STEPS = tuple(range(4, 121, 4))
EXTRA = {  # (maze, seed of its edits), found by searching for waits
    "ariadne": (("img_679.png", 73), ("img_978.png", 15), ("img_1913.png", 17)),
    "large": (("365.png", 133), ("658.png", 14), ("img_4135.png", 13)),
    "hdplanner": (("img_373.png", 112), ("658.png", 29), ("img_323.png", 31)),
    "ours": (),  # it waits by the same code as large
}


def edits_at(seed: int, steps: tuple[int, ...], per_step: int) -> list[dict]:
    rng = random.Random(seed)
    return [{"step": step, "kind": rng.choice(("drop", "smash")),
             "c": rng.randint(1, COLS - 3), "r": rng.randint(1, ROWS - 3)}
            for step in steps for _ in range(per_step)]


class _Recording(robots.Policy):
    """Notes the gap between the two best scores: how close a choice was."""

    margin = float("inf")

    def choose(self, graph):
        scores = sorted(self.scores(graph).tolist(), reverse=True)
        if len(scores) > 1:
            self.margin = min(self.margin, scores[0] - scores[1])
        return super().choose(graph)


def race(policy: robots.Policy, robot_id: str, name: str, maze: Maze, edits: list[dict]) -> dict:
    graphs = []
    builder = "build_beacon" if robot_id == "hdplanner" else "build_uniform"
    build = getattr(robots, builder)

    def recorded(*args):
        graph = build(*args)
        graphs.append([len(graph.nodes), int(graph.adj.sum()), float(graph.utility.sum()),
                       len(graph.neighbours), *(int(n) for n in graph.neighbours), *getattr(graph, "beacons", [])])
        return graph

    setattr(robots, builder, recorded)
    try:
        trace = robots.run_race(robot_id, maze, edits, policy=policy)
    finally:
        setattr(robots, builder, build)
    return {"maze": name, "code": encode(maze), "edits": edits, "path": trace.path,
            "graphs": graphs, "end": trace.end, "steps": trace.steps, "refused": trace.refused,
            "stuckAt": trace.stuck_at, "distance": trace.distance, "area": trace.area}


def main() -> None:
    names = sorted(path.name for path in TRAIN.glob("*.png"))
    names = random.Random(SEED).sample(names, RACES)
    for robot_id in sys.argv[1:] or ROBOTS:
        policy = _Recording(robot_id)
        races = []
        for i, name in enumerate(names):
            edits = edits_at(SEED + i, EDIT_STEPS, EDITS_PER_STEP) if i >= RACES // 2 else []
            races.append(race(policy, robot_id, name, from_png(TRAIN / name), edits))
        path = OUT / f"parity-{robot_id}.json"
        extra = [race(policy, robot_id, name, from_png(TRAIN / name), edits_at(seed, EXTRA_STEPS, EDITS_PER_STEP))
                 for name, seed in EXTRA[robot_id]]
        path.write_text(f'{{"races":[\n{_lines(races)}\n],\n"extra":[\n{_lines(extra)}\n]}}\n')
        print(f"wrote {path}: smallest score gap {policy.margin:.2e}")
        report(races)
        report(extra)


def _lines(races: list[dict]) -> str:
    return ",\n".join(json.dumps(r, separators=(",", ":")) for r in races)


def report(races: list[dict]) -> None:
    """How many races exercise each of the harder rules."""
    refused = waits = resumed = 0
    for r in races:
        path = r["path"]
        # A step without a move is a wait unless the move was refused.
        waited = [i for i in range(r["steps"]) if path[i] == path[i + 1]] if not r["refused"] else []
        refused += r["refused"] > 0
        waits += bool(waited)
        resumed += bool(waited) and any(path[i] != path[i + 1] for i in range(waited[0] + 1, r["steps"]))
    ends = {end: sum(r["end"] == end for r in races) for end in sorted({r["end"] for r in races})}
    print(f"  refused {refused}, waited {waits}, waited then moved {resumed}, ends {ends}")


if __name__ == "__main__":
    main()
