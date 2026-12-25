"""The training environment: darklab's race, with a maze that changes mid-run.

The loop is darklab.robots.run_race for a `large`-style robot, one decision at a
time. The observations and the reward are those of the authors' env.py and
worker.py (large-scale-DRL-exploration 8aabb0d, (c) 2024 MARMot Lab, MIT).
"""
import hashlib
import json
import math
import random
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import numpy as np
import torch

from darklab.graph_uniform import K_NEAREST, Graph, build_uniform, uniform_points
from darklab.grid import COLS, ROWS, Maze, decode, from_png, start_px
from darklab.robots import EXPLORED_LEFT, MIN_UTILITY, _is_stuck, _near_block, model_inputs
from darklab.world import FREE_PX, SENSOR_RANGE, Belief, World, line_offsets, segments_clear

LAB = Path(__file__).resolve().parents[1]
TRAIN_MAPS = LAB / "vendor" / "large" / "DungeonMaps" / "train"
EVAL_MAPS = LAB / "vendor" / "ariadne" / "DungeonMaps" / "test"
GALLERY = LAB.parent / "site" / "public" / "data" / "gallery.json"
EVAL_IDS = LAB / "eval" / "eval_ids.json"
SPLIT = LAB / "train" / "split.json"

SEED = 2026
HELD_BACK = 200
_LATTICE_POINTS = uniform_points()


def maze_hash(maze: Maze) -> str:
    """Identifies the walls of a maze, whatever its file name or start."""
    return hashlib.sha256(np.packbits(maze.cells.ravel()).tobytes()).hexdigest()


@cache
def split_mazes() -> tuple[tuple[Path, ...], tuple[Path, ...]]:
    """(training, held back). One file per distinct maze; none in the gallery or
    the evaluation set.

    The upload for Colab has no gallery or evaluation mazes, so it carries the
    result in split.json instead (train/make_zip.py)."""
    if SPLIT.exists():
        names = json.loads(SPLIT.read_text())
        return tuple(tuple(TRAIN_MAPS / name for name in names[key]) for key in ("training", "held_back"))
    excluded = {maze_hash(decode(entry["code"])) for entry in json.loads(GALLERY.read_text())}
    excluded |= {maze_hash(from_png(EVAL_MAPS / name)) for name in json.loads(EVAL_IDS.read_text())["mazes"]}
    unique: dict[str, Path] = {}
    for path in sorted(TRAIN_MAPS.glob("*.png")):
        key = maze_hash(from_png(path))
        if key not in excluded:
            unique.setdefault(key, path)
    paths = sorted(unique.values())
    held_back = set(random.Random(SEED).sample(paths, HELD_BACK))
    return tuple(p for p in paths if p not in held_back), tuple(sorted(held_back))


def edit_plan(rng: random.Random) -> list[dict]:
    """3 to 6 drops or smashes at decisions 3 to 40, in the order they happen."""
    edits = [{"step": rng.randint(3, 40), "kind": rng.choice(("drop", "smash")),
              "c": rng.randint(1, COLS - 3), "r": rng.randint(1, ROWS - 3)}
             for _ in range(rng.randint(3, 6))]
    return sorted(edits, key=lambda edit: edit["step"])


def training_edits(index: int) -> list[dict]:
    """Episode `index`: half have no edits."""
    rng = random.Random(f"{SEED}-edits-{index}")
    return edit_plan(rng) if rng.random() < 0.5 else []


@dataclass
class Episode:
    index: int
    maze: Maze
    edits: list[dict]


def training_episode(training: Sequence[Path], index: int) -> Episode:
    """The maze and edits of episode `index`: every maze once, then reshuffled."""
    epoch, at = divmod(index, len(training))
    order = list(range(len(training)))
    random.Random(f"{SEED}-order-{epoch}").shuffle(order)
    return Episode(index, from_png(training[order[at]]), training_edits(index))


@dataclass(eq=False)
class Critic:
    """The graph of the whole real maze: ground_truth_graph.py."""
    nodes: np.ndarray  # int [n, 2]
    adj: np.ndarray  # bool [n, n]


def critic_graph(world: World) -> Critic:
    """Every lattice point on a free pixel, joined to those of its 20 nearest
    (itself included) that it sees."""
    free = world.pixels == FREE_PX
    nodes = _LATTICE_POINTS[free[_LATTICE_POINTS[:, 1], _LATTICE_POINTS[:, 0]]]
    d2 = ((nodes[:, None, :] - nodes[None, :, :]) ** 2).sum(axis=2)
    nearest = np.argsort(d2, axis=1, kind="stable")[:, :K_NEAREST]
    source = np.repeat(np.arange(len(nodes)), nearest.shape[1])
    target = nearest.ravel()
    delta = np.abs(nodes[target] - nodes[source]).max(axis=1)
    short = delta <= SENSOR_RANGE
    clear = np.zeros(len(source), dtype=bool)
    clear[short] = segments_clear(free, nodes[source[short]], nodes[target[short]])
    # The authors have no length limit; segments_clear does, so walk the rest.
    for i in np.nonzero(~short)[0]:
        a, b = nodes[source[i]], nodes[target[i]]
        xy = line_offsets(int(b[0] - a[0]), int(b[1] - a[1])) + a
        clear[i] = free[xy[:, 1], xy[:, 0]].all()
    adj = np.zeros((len(nodes), len(nodes)), dtype=bool)
    adj[source[clear], target[clear]] = True
    return Critic(nodes, adj)


@dataclass(eq=False)
class View:
    """One network's inputs, unpadded. Padding happens when a batch is made."""
    nodes: np.ndarray  # float32 [n, 4]
    adj: np.ndarray  # bool [n, n]
    current: int
    edges: np.ndarray  # int64 [20]
    padding: np.ndarray  # uint8 [20]


@dataclass(eq=False)
class Observation:
    policy: View
    critic: View


@dataclass(eq=False)
class Transition:
    now: Observation
    action: int  # the slot taken, 1..19
    reward: float
    done: bool  # nothing follows: explored, stopped or trapped, not out of steps
    after: Observation


def policy_tensors(view: View) -> tuple:
    """PolicyNet's arguments for one decision, on the CPU."""
    return (torch.from_numpy(view.nodes)[None], torch.from_numpy(view.edges.copy())[None, None],
            torch.tensor([[[view.current]]]), None,
            torch.from_numpy(view.padding.astype(np.int64))[None, None],
            torch.from_numpy(~view.adj).float()[None])


class ShiftEnv:
    """One episode. While not `over`, `graph` is the decision to make."""

    def __init__(self, maze: Maze, edits: Sequence[dict] = (), limit: int = 128) -> None:
        self.edits, self.limit = list(edits), limit
        self.world = World(maze)
        self.belief = Belief()
        self.pos = start_px(maze)
        self.belief.sense(self.world, self.pos)
        self.visited, self.path = {self.pos}, [self.pos]
        self._moved: list[tuple[int, int]] = []  # after each move or refused move
        self.distance, self.refused, self.steps = 0.0, 0, 0
        self.over, self.end = False, None
        self.graph: Graph | None = None
        self.critic = critic_graph(self.world)
        self._first = True
        self._advance()

    def _advance(self) -> None:
        """Go to the next decision, or to the end, as run_race does."""
        while True:
            changed = False
            for edit in self.edits:
                if edit["step"] != self.steps:
                    continue
                if edit["kind"] == "drop" and _near_block(self.pos, edit["c"], edit["r"]):
                    continue
                changed |= self.world.edit(edit["kind"], edit["c"], edit["r"])
            if changed:
                self.belief.sense(self.world, self.pos)
                self.critic = critic_graph(self.world)
            self.graph = build_uniform(self.belief, self.pos, self.visited, MIN_UTILITY["large"])
            unseen = self.world.reachable(self.pos) & (self.belief.grid != FREE_PX)
            if np.count_nonzero(unseen) <= EXPLORED_LEFT:
                self.over, self.end = True, "explored"
            elif self.steps == self.limit:
                self.over, self.end = True, "stuck" if self._stuck() else "limit"
            else:
                waiting = ("trapped" if not self.graph.neighbours
                           else "stopped" if not self.graph.utility.any() else None)
                if waiting is None:
                    return
                if any(self.steps < edit["step"] < self.limit for edit in self.edits):
                    self.steps += 1
                    self.path.append(self.pos)
                    continue
                self.over, self.end = True, waiting
            return

    def _stuck(self) -> bool:
        return _is_stuck([self.path[0], *self._moved])

    def observation(self) -> Observation:
        graph = self.graph
        inputs = model_inputs(graph)
        policy = View(inputs["node_inputs"][0], graph.adj, graph.current,
                      inputs["edge_inputs"][0, 0], inputs["edge_padding_mask"][0, 0].astype(np.uint8))

        truth = self.critic.nodes

        def nearest(point: np.ndarray) -> int:
            return int(((truth - point) ** 2).sum(axis=1).argmin())

        # As the authors have it: unmapped nodes read 1 at first and -1 later.
        utility = np.full(len(truth), 1.0 if self._first else -1.0)
        for point, value in zip(graph.nodes, graph.utility):
            utility[nearest(point)] = value
        unexplored = self.belief.grid[truth[:, 1], truth[:, 0]] != FREE_PX
        features = np.stack([truth[:, 0] / 640, truth[:, 1] / 640, utility / 50, unexplored], axis=1)
        slots = [nearest(graph.nodes[j]) for j in (graph.current, *graph.neighbours)]
        edges = np.zeros(K_NEAREST, dtype=np.int64)
        edges[:len(slots)] = slots
        critic = View(features.astype(np.float32), self.critic.adj, slots[0], edges, policy.padding)
        return Observation(policy, critic)

    def step(self, slot: int) -> tuple[float, bool]:
        """Move to graph.neighbours[slot - 1]. Returns (reward, explored)."""
        before = self.belief.frontiers()
        target = tuple(self.graph.nodes[self.graph.neighbours[slot - 1]].tolist())
        travelled = 0.0
        if self.world.segment_clear(self.pos, target):
            travelled = math.sqrt((target[0] - self.pos[0]) ** 2 + (target[1] - self.pos[1]) ** 2)
            self.distance += travelled
            self.pos = target
            self.visited.add(target)
            self.belief.sense(self.world, target)
        else:
            self.refused += 1
            self.belief.bump(self.world, self.pos, target)
        self._moved.append(self.pos)
        self.steps += 1
        self.path.append(self.pos)
        self._first = False

        # env.py calculate_reward: travel / 64, and 1/50 per frontier that went.
        after = set(map(tuple, self.belief.frontiers().tolist()))
        gone = sum(tuple(point) not in after for point in before.tolist())
        reward = -travelled / 64 + gone / 50
        self._advance()
        explored = self.end == "explored"
        return reward + 20 * explored, explored

    def rollout(self, policy: torch.nn.Module, generator: torch.Generator) -> list[Transition]:
        """Play to the end, sampling each move from the policy (worker.py)."""
        transitions = []
        now = None if self.over else self.observation()
        while not self.over:
            with torch.no_grad():
                logp = policy(*policy_tensors(now.policy))
            slot = int(torch.multinomial(logp.exp(), 1, generator=generator))
            reward, done = self.step(slot)
            after = self.observation()
            # Nowhere new to go is the authors' done (env.py check_done): nothing follows.
            terminal = done or self.end in ("stopped", "trapped")
            transitions.append(Transition(now, slot, reward, terminal, after))
            now = after
        return transitions
