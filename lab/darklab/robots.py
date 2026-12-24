"""The robots: their exported policies and the race each one runs.

The TypeScript engine must reproduce run_race move for move.

Model (authors' PolicyNet; features are computed in float64 and then stored as
float32, which a Float32Array does the same way):
    node_inputs       float32 [1, n, 4]   x / 640, y / 640, utility / 50, visited
    edge_mask         float32 [1, n, n]   0 where the edge i -> j exists, else 1
    current_index     int64   [1, 1, 1]   the robot's node
    edge_inputs       int64   [1, 1, 20]  the robot's node, its moves, then zeros
    edge_padding_mask int64   [1, 1, 20]  1 on slot 0 and on every unused slot
    logp (output)     float32 [1, 20]     log-probability of each slot
"""
import math
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import numpy as np
import onnxruntime

from darklab.graph_uniform import K_NEAREST, Graph, build_uniform
from darklab.grid import CELL, Maze, start_px
from darklab.world import FREE_PX, Belief, World

MODELS = Path(__file__).resolve().parents[2] / "site" / "public" / "models"
# A node's utility below this becomes 0.
MIN_UTILITY = {"ariadne": 3, "large": 5, "ours": 5}

EXPLORED_LEFT = 250  # explored: at most this many reachable pixels unseen
STUCK_WINDOW, STUCK_SPOTS = 20, 2
DROP_MARGIN = 14  # a block this close to the robot is not dropped


def model_inputs(graph: Graph) -> dict[str, np.ndarray]:
    features = np.stack([graph.nodes[:, 0] / 640, graph.nodes[:, 1] / 640,
                         graph.utility / 50, graph.visited], axis=1)
    slots = [graph.current, *graph.neighbours]
    edges = np.zeros(K_NEAREST, dtype=np.int64)
    edges[:len(slots)] = slots
    padding = np.ones(K_NEAREST, dtype=np.int64)
    padding[1:len(slots)] = 0
    return {
        "node_inputs": features.astype(np.float32)[None],
        "edge_mask": (~graph.adj).astype(np.float32)[None],
        "current_index": np.array([[[graph.current]]], dtype=np.int64),
        "edge_inputs": edges[None, None],
        "edge_padding_mask": padding[None, None],
    }


class Policy:
    def __init__(self, robot_id: str, path: str | Path | None = None) -> None:
        options = onnxruntime.SessionOptions()
        # One thread: the same sums in the same order on every run.
        options.intra_op_num_threads = options.inter_op_num_threads = 1
        self._session = onnxruntime.InferenceSession(
            str(path or MODELS / f"{robot_id}.onnx"), options, providers=["CPUExecutionProvider"])

    def scores(self, graph: Graph) -> np.ndarray:
        """Log-probability of each of graph.neighbours, in the same order."""
        logp = self._session.run(["logp"], model_inputs(graph))[0]
        return logp[0, 1:1 + len(graph.neighbours)]

    def choose(self, graph: Graph) -> int:
        """The best-scoring node; ties go to the lowest node index."""
        scores = self.scores(graph)
        return min(zip(graph.neighbours, scores), key=lambda move: (-move[1], move[0]))[0]


_policy = cache(Policy)


@dataclass
class Trace:
    path: list[tuple[int, int]]  # the start, then the position after every step
    distance: float  # px
    area: int  # pixels known to be free
    steps: int  # decisions used: moves, refused moves and waits
    refused: int
    end: str  # 'explored' | 'stopped' | 'stuck' | 'trapped' | 'limit'
    stuck_at: int | None  # steps taken when the robot was first stuck (see run_race)


def _near_block(pos: tuple[int, int], c: int, r: int) -> bool:
    """Whether pos is within DROP_MARGIN of the 2 x 2 cells at (c, r)."""
    dx, dy = (max(low - p, 0, p - (low + 2 * CELL - 1)) for p, low in zip(pos, (c * CELL, r * CELL)))
    return dx * dx + dy * dy <= DROP_MARGIN**2


def _is_stuck(spots: list[tuple[int, int]]) -> bool:
    return len(spots) > STUCK_WINDOW and len(set(spots[-STUCK_WINDOW:])) <= STUCK_SPOTS


def run_race(robot_id: str, maze: Maze, edits: Sequence[dict] = (), limit: int = 128,
             policy: Policy | None = None) -> Trace:
    """One robot, alone, from the maze's start.

    `edits` are {step, kind, c, r}: each is applied before decision number `step`
    (0-based), in the given order. A step is one decision. Before each one, in
    order: apply its edits, look around again if they changed the maze, end if
    explored. Then the robot
      - is trapped if it has no move, else stopped if no move-graph node has any
        utility: if some edit has step > this one and < limit it waits (the step
        counts, it does not move), otherwise the race ends with that reason;
      - else makes the policy's move. If the real maze blocks the line, the move
        is refused: the robot stays and the first wall pixel on the line walk is
        written into its belief (Belief.bump). Otherwise it moves and looks.
    The start counts as visited. A distance is math.sqrt of the integer squared
    length, summed in order.

    Stuck: keep a list of spots, holding the start and then the position after
    every move and every refused move (waits add nothing). The robot is stuck
    when the list has more than 20 entries and its last 20 hold 2 or fewer
    different spots. stuck_at is the number of steps taken (waits included) when
    that first happened; it never ends a race. A race that reaches the limit ends
    'stuck' if the robot is stuck then, else 'limit'.
    """
    min_utility = MIN_UTILITY[robot_id]
    policy = policy or _policy(robot_id)
    world, belief = World(maze), Belief()
    pos = start_px(maze)
    belief.sense(world, pos)
    visited, path, spots = {pos}, [pos], [pos]
    distance, refused, stuck_at, end = 0.0, 0, None, None

    for step in range(limit + 1):
        changed = False
        for edit in edits:
            if edit["step"] != step:
                continue
            if edit["kind"] == "drop" and _near_block(pos, edit["c"], edit["r"]):
                continue
            changed |= world.edit(edit["kind"], edit["c"], edit["r"])
        if changed:
            belief.sense(world, pos)

        unseen = world.reachable(pos) & (belief.grid != FREE_PX)
        if np.count_nonzero(unseen) <= EXPLORED_LEFT:
            end = "explored"
            break
        if step == limit:
            break

        graph = build_uniform(belief, pos, visited, min_utility)
        waiting = ("trapped" if not graph.neighbours
                   else "stopped" if not graph.utility.any() else None)
        if waiting:
            if not any(step < edit["step"] < limit for edit in edits):
                end = waiting
                break
        else:
            target = tuple(graph.nodes[policy.choose(graph)].tolist())
            if world.segment_clear(pos, target):
                distance += math.sqrt((target[0] - pos[0]) ** 2 + (target[1] - pos[1]) ** 2)
                pos = target
                visited.add(pos)
                belief.sense(world, pos)
            else:
                refused += 1
                belief.bump(world, pos, target)
            spots.append(pos)
        path.append(pos)
        if stuck_at is None and _is_stuck(spots):
            stuck_at = len(path) - 1

    if end is None:
        end = "stuck" if _is_stuck(spots) else "limit"
    area = int(np.count_nonzero(belief.grid == FREE_PX))
    return Trace(path, distance, area, len(path) - 1, refused, end, stuck_at)
