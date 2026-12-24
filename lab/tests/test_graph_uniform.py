import numpy as np

from darklab.graph_uniform import build_uniform, uniform_points
from darklab.world import Belief, World, line_offsets
from test_world import centre, open_maze


def explored(world, *positions):
    belief = Belief()
    for pos in positions:
        belief.sense(world, pos)
    return belief


def setup():
    world = World(open_maze(walls=[(11, r) for r in range(5, 14)]))
    pos = centre(9, 9)
    return world, pos, explored(world, pos, centre(14, 3), centre(9, 14))


def assert_edges_clear(graph, belief):
    for i, j in zip(*np.nonzero(graph.adj)):
        a, b = graph.nodes[i], graph.nodes[j]
        assert ((b - a) ** 2).sum() <= 78**2
        xy = line_offsets(*(b - a)) + a
        assert (belief.grid[xy[:, 1], xy[:, 0]] == 255).all()


def test_the_lattice_is_30_by_30_rounded_linspaces():
    points = uniform_points()
    xs = np.linspace(0, 639, 30).round().astype(int)
    ys = np.linspace(0, 479, 30).round().astype(int)
    assert points.tolist() == [[x, y] for x in xs for y in ys]


def test_node_0_is_the_robot_and_the_rest_are_known_free_lattice_points():
    _, pos, belief = setup()
    graph = build_uniform(belief, pos, set(), 3)
    assert graph.current == 0 and graph.nodes[0].tolist() == list(pos)
    rest = graph.nodes[1:].tolist()
    assert rest == [p for p in uniform_points().tolist()
                    if belief.grid[p[1], p[0]] == 255 and p != list(pos)]


def test_a_robot_on_a_lattice_point_is_not_listed_twice():
    world = World(open_maze())
    pos = next(tuple(p) for p in uniform_points().tolist() if p[0] > 150 and p[1] > 150)
    graph = build_uniform(explored(world, pos), pos, set(), 3)
    assert len({tuple(p) for p in graph.nodes.tolist()}) == len(graph.nodes)


def test_edges_are_short_and_cross_only_known_free_pixels():
    _, pos, belief = setup()
    graph = build_uniform(belief, pos, set(), 3)
    assert graph.adj.diagonal().all() and graph.adj.sum(axis=1).max() <= 20
    assert_edges_clear(graph, belief)


def test_neighbours_come_from_the_current_row_nearest_first():
    _, pos, belief = setup()
    graph = build_uniform(belief, pos, set(), 3)
    assert 0 not in graph.neighbours and graph.neighbours
    assert sorted(graph.neighbours) == [j for j in np.nonzero(graph.adj[0])[0] if j]
    keys = [(int(((graph.nodes[j] - pos) ** 2).sum()), j) for j in graph.neighbours]
    assert keys == sorted(keys)


def test_no_edge_crosses_a_block_dropped_and_sensed():
    world, pos, belief = setup()
    before = build_uniform(belief, pos, set(), 3)
    assert world.edit("drop", 6, 8)
    belief.sense(world, pos)
    after = build_uniform(belief, pos, set(), 3)
    assert after.adj.sum() < before.adj.sum()
    assert_edges_clear(after, belief)
    for j in after.neighbours:
        assert world.segment_clear(pos, tuple(after.nodes[j]))


def test_small_and_visited_utilities_become_zero():
    _, pos, belief = setup()
    raw = build_uniform(belief, pos, set(), 1)
    assert raw.utility.max() > 5
    strict = build_uniform(belief, pos, set(), 5)
    assert strict.utility.tolist() == [u if u >= 5 else 0 for u in raw.utility.tolist()]
    best = int(raw.utility.argmax())
    seen = build_uniform(belief, pos, {tuple(raw.nodes[best].tolist())}, 1)
    assert seen.utility[best] == 0 and seen.visited[best] and seen.visited.sum() == 1


def test_utility_counts_the_visible_frontiers_within_70_px():
    _, pos, belief = setup()
    graph = build_uniform(belief, pos, set(), 1)
    frontiers = belief.frontiers()
    for i in range(0, len(graph.nodes), 7):
        a = graph.nodes[i]
        count = 0
        for f in frontiers:
            if ((f - a) ** 2).sum() < 70**2:
                xy = line_offsets(*(f - a)) + a
                count += bool((belief.grid[xy[:, 1], xy[:, 0]] == 255).all())
        assert graph.utility[i] == count


def test_building_twice_gives_identical_arrays():
    _, pos, belief = setup()
    a, b = build_uniform(belief, pos, set(), 3), build_uniform(belief, pos, set(), 3)
    for name in ("nodes", "adj", "utility", "visited"):
        assert np.array_equal(getattr(a, name), getattr(b, name))
    assert a.neighbours == b.neighbours
