"""The graph ARiADNE and Large-Scale decide on, rebuilt from the belief each time.

The TypeScript port (site/src/engine/graphUniform.ts) must match it exactly.

Nodes: node 0 is the robot; then every point of a 30 x 30 lattice that is on a
known free pixel and is not the robot's own pixel, ordered by x then y.
Edges (directed): from each node, take the 20 nearest nodes, itself included,
ordered by (squared distance, node index); keep those at most 78 px away whose
line walk (darklab.world) stays on known free pixels.
Utility: frontier points with squared distance < 70**2 and a clear walk from the
node. It becomes 0 below `min_utility`, and on every visited node.

Derived from graph_generator.py and node.py of ARiADNE, Copyright (c) 2023
MARMot Lab @ NUS-ME, MIT licence (see LICENSE-MARMot.txt).
"""
from dataclasses import dataclass

import numpy as np

from darklab.world import FREE_PX, HEIGHT, SENSOR_RANGE, WIDTH, Belief, segments_clear

LATTICE = 30
K_NEAREST = 20
MAX_EDGE = 78
UTILITY_RANGE = SENSOR_RANGE - 10


def uniform_points() -> np.ndarray:
    """The lattice [900, 2] as (x, y), ordered by x then y."""
    # (2 i (size-1) + 29) // 58 is round(i (size-1) / 29); 29 is odd, so no ties.
    steps = LATTICE - 1
    xs, ys = ((2 * np.arange(LATTICE) * (size - 1) + steps) // (2 * steps) for size in (WIDTH, HEIGHT))
    return np.stack([xs.repeat(LATTICE), np.tile(ys, LATTICE)], axis=1)


_LATTICE_POINTS = uniform_points()


@dataclass(eq=False)
class Graph:
    nodes: np.ndarray  # int [n, 2], (x, y) pixels
    adj: np.ndarray  # bool [n, n], adj[i, j] = the edge i -> j
    utility: np.ndarray  # int [n]
    visited: np.ndarray  # bool [n]
    current: int  # the robot's node
    neighbours: list[int]  # the robot's moves, ordered by (distance, index)


def build_uniform(belief: Belief, pos: tuple[int, int], visited: set[tuple[int, int]],
                  min_utility: int) -> Graph:
    free = belief.grid == FREE_PX
    points = _LATTICE_POINTS[free[_LATTICE_POINTS[:, 1], _LATTICE_POINTS[:, 0]]]
    points = points[(points != np.asarray(pos)).any(axis=1)]
    nodes = np.concatenate([np.array([pos], dtype=np.int64), points])
    n = len(nodes)

    d2 = ((nodes[:, None, :] - nodes[None, :, :]) ** 2).sum(axis=2)
    # A stable sort leaves equal distances in node-index order.
    nearest = np.argsort(d2, axis=1, kind="stable")[:, :K_NEAREST]
    source = np.repeat(np.arange(n), nearest.shape[1])
    target = nearest.ravel()
    short = d2[source, target] <= MAX_EDGE**2
    source, target = source[short], target[short]
    clear = segments_clear(free, nodes[source], nodes[target])
    adj = np.zeros((n, n), dtype=bool)
    adj[source[clear], target[clear]] = True

    seen = np.array([tuple(p) in visited for p in nodes.tolist()], dtype=bool)
    utility = _visible_frontiers(free, nodes, belief.frontiers())
    utility[(utility < min_utility) | seen] = 0
    neighbours = [int(j) for j in nearest[0] if j != 0 and adj[0, j]]
    return Graph(nodes, adj, utility, seen, 0, neighbours)


def _visible_frontiers(free: np.ndarray, nodes: np.ndarray, frontiers: np.ndarray) -> np.ndarray:
    d2 = ((nodes[:, None, :] - frontiers[None, :, :]) ** 2).sum(axis=2)
    node, frontier = np.nonzero(d2 < UTILITY_RANGE**2)
    clear = segments_clear(free, nodes[node], frontiers[frontier])
    return np.bincount(node[clear], minlength=len(nodes))
