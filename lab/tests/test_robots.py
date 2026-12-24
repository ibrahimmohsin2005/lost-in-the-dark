import math

import numpy as np
import pytest

from darklab.robots import run_race
from test_world import centre, open_maze


class Stub:
    """Always moves to the neighbour that `pick` likes best."""

    def __init__(self, pick):
        self.pick = pick

    def choose(self, graph):
        return self.pick(graph)


def first(graph):
    return graph.neighbours[0]


def pacing():
    """Step between two lattice points for ever."""
    spots = []

    def pick(graph):
        here = tuple(graph.nodes[0].tolist())
        if len(spots) < 2:  # the start is not a lattice point
            spots.append(tuple(graph.nodes[first(graph)].tolist()))
        target = spots[0] if here != spots[0] else spots[1]
        return next(j for j in graph.neighbours if tuple(graph.nodes[j].tolist()) == target)

    return pick


def sealed_maze():
    """The start cell (2, 2) alone in a walled pocket of 4 x 4 cells, rest open."""
    ring = [(c, r) for c in range(1, 7) for r in range(1, 7) if c == 6 or r == 6]
    return open_maze(walls=ring)


def test_pacing_is_recorded_as_stuck_but_runs_to_the_limit():
    trace = run_race("ariadne", open_maze(), limit=30, policy=Stub(pacing()))
    assert (trace.end, trace.steps, trace.stuck_at) == ("stuck", 30, 20)
    start, a, b = trace.path[0], trace.path[1], trace.path[2]
    assert start == (2 * 16 + 15, 2 * 16 + 7)
    assert set(trace.path[1:]) == {a, b} and len(trace.path) == 31
    hops = [math.dist(p, q) for p, q in zip(trace.path, trace.path[1:])]
    assert trace.distance == pytest.approx(sum(hops), rel=1e-12)


def test_a_move_through_a_wall_is_refused():
    maze = open_maze(walls=[(3, r) for r in range(1, 12)])

    def through(graph):
        graph.nodes[first(graph)] = centre(5, 2)
        return first(graph)

    trace = run_race("ariadne", maze, limit=5, policy=Stub(through))
    assert (trace.refused, trace.steps, trace.distance) == (5, 5, 0.0)
    assert set(trace.path) == {trace.path[0]}


def test_the_start_of_a_walled_pocket_is_explored_at_once():
    trace = run_race("ariadne", sealed_maze(), policy=Stub(first))
    assert (trace.end, trace.steps, trace.stuck_at) == ("explored", 0, None)


def trap(monkeypatch):
    """Take every move away, as if the robot were walled in."""
    import darklab.robots as robots
    real = robots.build_uniform

    def walled_in(*args):
        graph = real(*args)
        graph.neighbours = []
        return graph

    monkeypatch.setattr(robots, "build_uniform", walled_in)


def test_trapped_ends_the_race_when_no_edits_remain(monkeypatch):
    trap(monkeypatch)
    trace = run_race("ariadne", open_maze(), policy=Stub(first))
    assert (trace.end, trace.steps) == ("trapped", 0)


def test_a_trapped_robot_waits_for_the_remaining_edits(monkeypatch):
    trap(monkeypatch)
    edits = [{"step": 3, "kind": "drop", "c": 30, "r": 20}]
    trace = run_race("ariadne", open_maze(), edits=edits, policy=Stub(first))
    assert (trace.end, trace.steps, trace.distance) == ("trapped", 3, 0.0)


def blind(monkeypatch, decisions=10**9):
    """Take every utility away for the first `decisions` graphs, so nothing looks worth a visit."""
    import darklab.robots as robots
    real = robots.build_uniform
    calls = []

    def no_utility(*args):
        graph = real(*args)
        calls.append(1)
        if len(calls) <= decisions:
            graph.utility = graph.utility * 0
        return graph

    monkeypatch.setattr(robots, "build_uniform", no_utility)


def test_stopped_ends_the_race_when_no_edits_remain(monkeypatch):
    blind(monkeypatch)
    trace = run_race("ariadne", open_maze(), policy=Stub(first))
    assert (trace.end, trace.steps) == ("stopped", 0)


def test_a_stopped_robot_waits_for_the_remaining_edits(monkeypatch):
    blind(monkeypatch)
    edits = [{"step": 30, "kind": "drop", "c": 30, "r": 20}]
    trace = run_race("ariadne", open_maze(), edits=edits, policy=Stub(first))
    assert (trace.end, trace.steps, trace.distance) == ("stopped", 30, 0.0)
    assert trace.stuck_at is None  # waiting is not looping


def test_a_stopped_robot_moves_again_once_it_sees_something(monkeypatch):
    blind(monkeypatch, decisions=3)
    edits = [{"step": 5, "kind": "drop", "c": 30, "r": 20}]
    trace = run_race("ariadne", open_maze(), edits=edits, limit=6, policy=Stub(first))
    assert (trace.end, trace.steps) == ("limit", 6)
    assert trace.path[3] == trace.path[0] != trace.path[4]


def test_waits_do_not_fill_the_stuck_window(monkeypatch):
    blind(monkeypatch, decisions=25)
    edits = [{"step": 29, "kind": "drop", "c": 30, "r": 20}]
    trace = run_race("ariadne", open_maze(), edits=edits, limit=30, policy=Stub(first))
    assert (trace.end, trace.stuck_at) == ("limit", None)


def test_a_race_that_runs_out_of_steps_ends_as_limit():
    trace = run_race("ariadne", open_maze(), limit=3, policy=Stub(first))
    assert (trace.end, trace.steps, trace.stuck_at) == ("limit", 3, None)


def test_a_refused_move_puts_the_wall_into_the_belief(monkeypatch):
    import darklab.robots as robots
    from darklab.world import Belief
    beliefs = []

    class Spy(Belief):
        def __init__(self):
            super().__init__()
            beliefs.append(self)

    monkeypatch.setattr(robots, "Belief", Spy)
    maze = open_maze(walls=[(3, r) for r in range(1, 12)])
    wall_x, y = 3 * 16, 2 * 16 + 7

    def through(graph):
        # Forget the wall the first look saw, so only the refusal can put it back.
        beliefs[0].grid[:, wall_x:wall_x + 16] = 0
        graph.nodes[first(graph)] = centre(5, 2)
        return first(graph)

    trace = run_race("ariadne", maze, limit=1, policy=Stub(through))
    assert trace.refused == 1 and trace.path[0] == (wall_x - 1, y)
    assert np.argwhere(beliefs[0].grid[:, wall_x:wall_x + 16] != 0).tolist() == [[y, 0]]
    assert beliefs[0].grid[y, wall_x] == 1


def test_refused_moves_fill_the_stuck_window():
    maze = open_maze(walls=[(3, r) for r in range(1, 12)])

    def through(graph):
        graph.nodes[first(graph)] = centre(5, 2)
        return first(graph)

    trace = run_race("ariadne", maze, limit=21, policy=Stub(through))
    assert (trace.end, trace.steps, trace.refused, trace.stuck_at) == ("stuck", 21, 21, 20)


def test_a_drop_within_14_px_of_the_robot_is_skipped():
    seen = []

    def look(graph):
        seen.append(len(graph.nodes))
        return first(graph)

    plain = run_race("ariadne", open_maze(), limit=1, policy=Stub(look))
    on_top = run_race("ariadne", open_maze(), limit=1, policy=Stub(look),
                      edits=[{"step": 0, "kind": "drop", "c": 3, "r": 2}])  # 1 px away
    clear = run_race("ariadne", open_maze(), limit=1, policy=Stub(look),
                     edits=[{"step": 0, "kind": "drop", "c": 4, "r": 2}])  # 17 px away
    assert seen[0] == seen[1] > seen[2]
    assert plain.path == on_top.path and clear.area < plain.area


@pytest.mark.slow
@pytest.mark.parametrize("robot", ["ariadne", "large"])
def test_the_same_maze_and_edits_give_the_same_race(robot):
    edits = [{"step": s, "kind": k, "c": c, "r": r} for s, k, c, r in
             [(4, "drop", 10, 8), (8, "drop", 20, 15), (12, "smash", 6, 10), (16, "drop", 28, 6)]]
    a, b = (run_race(robot, open_maze(walls=[(15, r) for r in range(1, 22)]), edits) for _ in range(2))
    assert a == b and a.steps > 16
