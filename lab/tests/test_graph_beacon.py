import numpy as np
import pytest

from darklab.graph_beacon import BeaconGraph, build_beacon, half_maps, thin
from darklab.grid import Maze, start_px
from darklab.robots import model_inputs, run_race
from darklab.world import Belief, World, line_offsets
from test_world import open_maze


def setup(sensor_px=80):
    """An open maze with a wall, seen from the start and two moves along the lattice."""
    maze = open_maze(walls=[(11, r) for r in range(5, 14)])
    world, origin = World(maze), start_px(maze)
    belief = Belief(sensor_px, 2)
    for dx, dy in ((0, 0), (100, 40), (20, 160)):
        belief.sense(world, (origin[0] + dx, origin[1] + dy))
    return world, origin, belief


def build(belief, origin, pos=None, visited=frozenset(), sensor_px=80):
    return build_beacon(belief, pos or origin, origin, set(visited), sensor_px)


def half(point):
    return np.asarray(point) // 2


def clear(free, a, b):
    xy = line_offsets(*(b - a)) + a
    return bool(free[xy[:, 1], xy[:, 0]].all())


def test_half_maps_are_wall_if_any_pixel_is_wall():
    grid = np.full((480, 640), 255, dtype=np.uint8)
    grid[0, 1], grid[2, 2], grid[4, 4], grid[5, 5] = 1, 0, 0, 1
    free, unknown = half_maps(grid)
    assert free.shape == (240, 320)
    assert not free[0, 0] and not unknown[0, 0]
    assert unknown[1, 1] and not free[1, 1]
    assert not unknown[2, 2] and not free[2, 2]
    assert free[3, 3]


def test_nodes_are_the_known_free_lattice_points_ordered_by_x_then_y():
    _, origin, belief = setup()
    graph = build(belief, origin)
    free, _ = half_maps(belief.grid)
    expected = [[x, y] for x in range(origin[0] % 20, 640, 20) for y in range(origin[1] % 20, 480, 20)
                if free[y // 2, x // 2]]
    assert graph.nodes.tolist() == expected
    assert graph.nodes[graph.current].tolist() == list(origin)


def test_edges_stay_in_the_5_by_5_block_and_cross_no_known_wall():
    _, origin, belief = setup()
    graph = build(belief, origin)
    free, _ = half_maps(belief.grid)
    assert graph.adj.diagonal().all() and (graph.adj == graph.adj.T).all()
    for i, j in zip(*np.nonzero(graph.adj)):
        a, b = graph.nodes[i], graph.nodes[j]
        assert np.abs(b - a).max() <= 40
        assert clear(free, half(a), half(b)) or clear(free, half(b), half(a))
    assert graph.neighbours == [j for j in np.nonzero(graph.adj[graph.current])[0] if j != graph.current]


def test_a_known_wall_on_the_full_size_walk_removes_the_move():
    _, origin, belief = setup()
    before = build(belief, origin)
    target = before.nodes[before.neighbours[-1]].tolist()
    xy = line_offsets(*(np.array(target) - origin)) + origin
    x, y = xy[len(xy) // 4]  # in a half pixel that holds no node
    belief.grid[y, x] = 1
    after = build(belief, origin)
    assert target in after.nodes.tolist()
    assert target not in after.nodes[after.neighbours].tolist()


def test_utility_counts_visible_half_map_frontiers_and_one_becomes_zero():
    _, origin, belief = setup()
    graph = build(belief, origin)
    free, unknown = half_maps(belief.grid)
    pad = np.pad(unknown, 1)
    near = sum(np.roll(pad, (dy, dx), (0, 1)).astype(int) for dy in (-1, 0, 1) for dx in (-1, 0, 1)
               if dx or dy)[1:-1, 1:-1]
    frontiers = np.argwhere((free & (near > 1) & (near < 8)).T)
    for i in range(0, len(graph.nodes), 5):
        a = half(graph.nodes[i])
        close = frontiers[((frontiers - a) ** 2).sum(axis=1) < 32**2]
        count = sum(clear(free, a, f) for f in close)
        assert graph.utility[i] == (count if count > 1 else 0)
    assert graph.utility.max() > 1


def test_visited_nodes_have_no_utility_and_beacons_all_have_some():
    _, origin, belief = setup()
    graph = build(belief, origin)
    assert graph.beacons and all(graph.utility[b] > 0 for b in graph.beacons)
    assert len(graph.beacons) <= 25
    again = build(belief, origin, visited={tuple(graph.nodes[graph.beacons[0]].tolist())})
    assert again.utility[graph.beacons[0]] == 0 and graph.beacons[0] not in again.beacons


def test_thinning_keeps_no_two_beacons_that_see_each_other_within_20_m():
    free = np.ones((240, 320), dtype=bool)
    free[:, 160] = False
    points = np.array([[x, y] for x in range(5, 320, 10) for y in range(5, 240, 10)])
    kept = thin(free, points)
    assert kept[0] == 0 and kept == sorted(kept)
    for n, i in enumerate(kept):
        for j in kept[n + 1:]:
            assert ((points[j] - points[i]) ** 2).sum() > 50**2 or not clear(free, points[i], points[j])
    for i in set(range(len(points))) - set(kept):  # dropped only for a reason
        assert any(((points[i] - points[k]) ** 2).sum() <= 50**2 and clear(free, points[k], points[i])
                   for k in kept if k < i)


def candidates(monkeypatch, count):
    """A graph with exactly `count` beacon candidates, and the sizes `thin` was asked to thin."""
    import darklab.graph_beacon as beacon
    _, origin, belief = setup()
    # Every free half pixel a frontier: each unvisited node has utility.
    monkeypatch.setattr(beacon, "frontier_points", lambda free, unknown: np.argwhere(free.T))
    useful = build(belief, origin)
    useful = useful.nodes[np.nonzero(useful.utility)[0]].tolist()
    assert len(useful) > 25
    calls = []
    # A `thin` that keeps everything, so that only the cap can cut the list.
    monkeypatch.setattr(beacon, "thin",
                        lambda free, points: calls.append(len(points)) or list(range(len(points))))
    graph = build(belief, origin, visited={tuple(p) for p in useful[count:]})
    assert np.count_nonzero(graph.utility) == count
    return graph, calls


def test_fewer_than_20_candidates_are_not_thinned(monkeypatch):
    graph, calls = candidates(monkeypatch, 19)
    assert calls == [] and graph.beacons == np.nonzero(graph.utility)[0].tolist()


def test_20_candidates_are_thinned(monkeypatch):
    graph, calls = candidates(monkeypatch, 20)
    assert calls == [20] and len(graph.beacons) == 20


def test_only_the_first_25_beacons_are_used(monkeypatch):
    graph, calls = candidates(monkeypatch, 26)
    assert calls == [26]
    assert graph.beacons == np.nonzero(graph.utility)[0][:25].tolist()


def test_inputs_put_the_robot_in_slot_0():
    nodes = np.array([[7, 7], [27, 7], [47, 27]])
    adj = np.ones((3, 3), dtype=bool)
    graph = BeaconGraph(nodes, adj, np.array([0, 5, 3]), np.array([False, False, True]),
                        current=1, neighbours=[0, 2], beacons=[0, 2])
    feed = model_inputs(graph)
    assert np.array_equal(feed["node_inputs"][0], np.array(
        [[-20 / 300, 0, 0, 0, 1], [0, 0, 5, 0, 0], [20 / 300, 20 / 300, 3, 1, 1]], dtype=np.float32))
    assert feed["edge_inputs"].shape == (1, 25, 1)
    assert feed["edge_inputs"][0, :4, 0].tolist() == [1, 0, 2, 0]
    assert feed["edge_padding_mask"][0, 0].tolist() == [1, 0, 0] + [1] * 22
    assert feed["center_index"][0, 0].tolist() == [0, 2] + [0] * 23
    # The authors mask every slot that holds node 0, padding or not.
    assert feed["center_mask"][0, 0].tolist() == [1, 0] + [1] * 23
    assert not feed["edge_mask"].any()


def test_a_100_px_sensor_sees_further():
    short, far = Belief(), Belief(100)
    world = World(open_maze())
    short.sense(world, (320, 240))
    far.sense(world, (320, 240))
    assert short.grid[240, 320 + 90] == 0 and far.grid[240, 320 + 90] == 255


def test_hdplanners_sensor_works_on_the_half_map():
    world = World(open_maze(walls=[(12, r) for r in range(1, 29)]))
    belief = Belief(80, 2)
    belief.sense(world, (10 * 16 + 9, 10 * 16 + 9))
    blocks = belief.grid.reshape(240, 2, 320, 2)
    assert (blocks.min(axis=(1, 3)) == blocks.max(axis=(1, 3))).all()
    y = 10 * 16 + 9
    assert belief.grid[y, 13 * 16 - 1] == 1  # 9 half pixels deep: the whole 16 px wall
    assert (belief.grid[:, 13 * 16:] == 0).all()


def test_only_hdplanner_takes_another_sensor_range():
    with pytest.raises(ValueError):
        run_race("ariadne", open_maze(), sensor_px=100)


@pytest.mark.slow
def test_hdplanner_races_and_repeats_itself():
    edits = [{"step": s, "kind": k, "c": c, "r": r} for s, k, c, r in
             [(4, "drop", 10, 8), (8, "drop", 20, 15), (12, "smash", 6, 10), (16, "drop", 28, 6)]]
    maze = open_maze(walls=[(15, r) for r in range(1, 22)])
    a, b = (run_race("hdplanner", maze, edits) for _ in range(2))
    assert a == b and a.steps > 10
    assert run_race("hdplanner", maze, sensor_px=100).end == "explored"
