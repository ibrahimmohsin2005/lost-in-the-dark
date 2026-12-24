"""The graph HDPlanner decides on, rebuilt from the belief each time.

The TypeScript port (site/src/engine/graphBeacon.ts) must match it exactly.
Everything is integer arithmetic.

Half map (320 x 240, 0.4 m per pixel): half pixel (hx, hy) covers belief pixels
(2 hx .. 2 hx + 1, 2 hy .. 2 hy + 1). It is wall if any of the four is wall, else
unknown if any is unknown, else free (the sensor, Belief with scale 2, fills all
four alike; only Belief.bump writes a single one). A full-size point p is in half
pixel p // 2. All walks below are darklab.world line walks on the half map, over known
free half pixels, both ends included, unless said otherwise.

Nodes: the points origin + 20 (i, j), for any integers i, j, that are inside the
map and whose half pixel is free; ordered by x then y. `origin` is the robot's
start, so it and every node it can move to are on the lattice.
Edges (symmetric, self included): a and b are joined if |dx| <= 40 and
|dy| <= 40 full pixels and the walk a -> b or the walk b -> a is clear.
Moves (`neighbours`): the robot's edges, itself left out, by ascending node
index; a move is also left out if the FULL-SIZE walk from the robot to it meets
a pixel the belief knows is wall (so a refused move is not offered again).
Frontiers: a free half pixel with 2 to 7 unknown ones among its 8 neighbours
(outside the map does not count).
Utility: frontiers f with 25 |f - node|^2 < 4 sensor_px^2 (half pixels: 0.8 x
sensor range) and a clear walk node -> f. It becomes 0 if it is 1 or less, and
on every visited node.
Beacons: the nodes with utility > 0, in node order. If there are 20 or more they
are thinned first (`thin`): take them in order; one not yet dropped is kept and
drops every candidate within 20 m (squared half-pixel distance <= 2500) that it
has a clear walk to. Then only the first 25 are used.

Four deliberate differences from the authors' code:
1. Node order is x then y; theirs is the order of their quadtree. It decides the
   thinning, which node is node 0 and how ties break.
2. The robot is in slot 0. Theirs leaves it in node order and the network masks
   slot 0 as well, so their lowest-index neighbour is never offered.
3. The start counts as visited; theirs only once the robot comes back to it.
4. A move whose full-size walk meets a known wall is left out; they have no
   full-size map.

Derived from agent.py, local_node_manager_quadtree.py and utils.py of HDPlanner,
Copyright (c) 2024 MARMot Lab @ NUS-ME, MIT licence (see LICENSE-HDPlanner.txt).
"""
from dataclasses import dataclass

import numpy as np

from darklab.graph_uniform import Graph
from darklab.world import FREE_PX, HEIGHT, SENSOR_RANGE, UNKNOWN_PX, WALL_PX, WIDTH, Belief, \
    frontier_points, segments_clear

SPACING = 20  # full px between nodes: 4 m
REACH = 2 * SPACING  # per axis: the 5 x 5 block
THIN_FROM, THIN_RADIUS, MAX_BEACONS = 20, 50, 25  # the radius is in half pixels


@dataclass(eq=False)
class BeaconGraph(Graph):
    beacons: list[int]  # node indices, ascending


def half_maps(grid: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Masks [240, 320] of the free and the unknown half pixels."""
    blocks = grid.reshape(HEIGHT // 2, 2, WIDTH // 2, 2)
    wall = (blocks == WALL_PX).any(axis=(1, 3))
    unknown = (blocks == UNKNOWN_PX).any(axis=(1, 3)) & ~wall
    return ~wall & ~unknown, unknown


def thin(free: np.ndarray, points: np.ndarray) -> list[int]:
    """Indices of the beacon candidates kept, `points` being half pixels in node order."""
    dropped = np.zeros(len(points), dtype=bool)
    kept = []
    for i, point in enumerate(points):
        if dropped[i]:
            continue
        kept.append(i)
        near = np.nonzero(((points - point) ** 2).sum(axis=1) <= THIN_RADIUS**2)[0]
        dropped[near[segments_clear(free, np.broadcast_to(point, (len(near), 2)), points[near])]] = True
    return kept


def build_beacon(belief: Belief, pos: tuple[int, int], origin: tuple[int, int],
                 visited: set[tuple[int, int]], sensor_px: int = SENSOR_RANGE) -> BeaconGraph:
    free, unknown = half_maps(belief.grid)
    xs, ys = (np.arange(o % SPACING, size, SPACING) for o, size in zip(origin, (WIDTH, HEIGHT)))
    lattice = np.stack([xs.repeat(len(ys)), np.tile(ys, len(xs))], axis=1)
    nodes = lattice[free[lattice[:, 1] // 2, lattice[:, 0] // 2]]
    half = nodes // 2
    current = int(np.nonzero((nodes == pos).all(axis=1))[0][0])

    source, target = np.nonzero((np.abs(nodes[:, None, :] - nodes[None, :, :]) <= REACH).all(axis=2))
    clear = segments_clear(free, half[source], half[target])
    adj = np.zeros((len(nodes), len(nodes)), dtype=bool)
    adj[source[clear], target[clear]] = True
    adj |= adj.T

    moves = np.nonzero(adj[current])[0]
    moves = moves[moves != current]
    unfelt = segments_clear(belief.grid != WALL_PX, np.broadcast_to(nodes[current], (len(moves), 2)),
                            nodes[moves])
    neighbours = moves[unfelt].tolist()

    seen = np.array([tuple(p) in visited for p in nodes.tolist()], dtype=bool)
    utility = np.zeros(len(nodes), dtype=np.int64)
    fresh = np.nonzero(~seen)[0]
    frontiers = frontier_points(free, unknown)
    d2 = ((half[fresh, None, :] - frontiers[None, :, :]) ** 2).sum(axis=2)
    node, frontier = np.nonzero(25 * d2 < 4 * sensor_px**2)
    visible = segments_clear(free, half[fresh[node]], frontiers[frontier])
    utility[fresh] = np.bincount(node[visible], minlength=len(fresh))
    utility[utility <= 1] = 0

    beacons = np.nonzero(utility)[0]
    if len(beacons) >= THIN_FROM:
        beacons = beacons[thin(free, half[beacons])]
    return BeaconGraph(nodes, adj, utility, seen, current, neighbours, beacons[:MAX_BEACONS].tolist())
