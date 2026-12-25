"""The evaluation's edits, its win rule and its account of a stopped race."""
import json

import numpy as np
import pytest

from darklab.grid import COLS, ROWS, Maze, from_png
from darklab.robots import run_race
from darklab.world import FREE_PX, WALL_PX, Belief
from eval.edits import CONDITIONS, EDITS, make_edits, maze_names
from eval.race import LiveWorld, best_frontier_count, one_race, why_stopped


def test_the_three_changed_conditions_share_times_and_places():
    plans = make_edits(["a.png", "b.png"])
    for plan in plans.values():
        drop, smash, both = (plan[c] for c in ("drop", "smash", "both"))
        assert 3 <= len(both) <= 6 and all(3 <= e["step"] <= 40 for e in both)
        strip = lambda edits: [(e["step"], e["c"], e["r"]) for e in edits]
        assert strip(drop) == strip(smash) == strip(both)
        assert {e["kind"] for e in drop} == {"drop"} and {e["kind"] for e in smash} == {"smash"}
    assert plans == make_edits(["a.png", "b.png"]) and plans["a.png"] != plans["b.png"]


def test_the_committed_edits_are_what_the_code_makes():
    saved = json.loads(EDITS.read_text())["mazes"]
    assert saved == make_edits(maze_names()) and len(saved) == 300
    assert CONDITIONS == ("unchanged", "drop", "smash", "both")


def two_rooms() -> Maze:
    cells = np.zeros((ROWS, COLS), dtype=bool)
    cells[1:-1, 1:-1] = True
    cells[1:-1, 8:10] = False  # a small room on the left, the big one on the right
    return Maze(cells, (2, 2))


def test_the_live_win_rule_looks_at_the_largest_region():
    maze = two_rooms()
    cells = maze.cells.copy()
    cells[1:-1, 8:10] = True
    world = LiveWorld(Maze(cells, maze.start))
    for r in range(1, ROWS - 2, 2):  # wall the start into the left room
        world.edit("drop", 8, r)
    world.edit("drop", 8, ROWS - 3)
    here = (2 * 16 + 15, 2 * 16 + 7)
    assert world.pixels[here[1], here[0]] == FREE_PX
    main = world.reachable(here)
    assert main[100, 400] and not main[here[1], here[0]]


def test_a_race_nobody_edits_is_run_race(maps):
    maze = from_png(maps / "test" / maze_names()[0])
    got, plain = one_race("large", maze, []), run_race("large", maze)
    assert (got["end"], got["distance"], got["steps"], got["area"]) == (plain.end, plain.distance, plain.steps,
                                                                       plain.area)
    assert got["why"] is None and got["edits_changed"] == 0 and not got["plain_would_win"]


def test_why_a_race_stopped():
    cells = np.zeros((ROWS, COLS), dtype=bool)
    cells[1:-1, 1:-1] = True
    cells[1:-1, 20] = False
    world = LiveWorld(Maze(cells, (2, 2)))
    belief = Belief()
    belief.grid[:] = world.pixels
    belief.grid[16:-16, 21 * 16:] = 0  # right of the wall: never seen
    for r in range(1, ROWS - 2, 2):
        world.edit("smash", 19, r)  # it goes, out of sight
    world.edit("smash", 19, ROWS - 3)
    pos = (47, 39)
    assert why_stopped(world, belief, pos) == "behind_gone_wall"
    belief.grid[belief.grid == WALL_PX] = 0
    assert why_stopped(world, belief, pos) == "open_route"


@pytest.mark.parametrize("robot", ["large", "hdplanner"])
def test_frontiers_in_view_below_a_model_s_threshold_are_still_counted(robot):
    cells = np.zeros((ROWS, COLS), dtype=bool)
    cells[1:-1, 1:-1] = True
    world, here = LiveWorld(Maze(cells, (5, 5))), (95, 87)
    belief = Belief()
    assert best_frontier_count(robot, belief.__class__(), here, [here], 80) == 0  # nothing mapped
    belief.sense(world, here)
    assert best_frontier_count(robot, belief, here, [here], 80) > 0


def test_a_stopped_race_records_what_it_left(maps):
    maze = from_png(maps / "test" / maze_names()[0])
    got = one_race("large", maze, [])
    assert got["unseen_px"] <= 250 and got["best_frontiers"] is None


def test_the_rubble_of_smashed_walls_is_told_apart_from_ground_beyond_it():
    cells = np.zeros((ROWS, COLS), dtype=bool)
    cells[1:-1, 1:-1] = True
    cells[1:-1, 20] = False
    world = LiveWorld(Maze(cells, (2, 2)))
    assert not world.rubble.any()
    world.edit("smash", 20, 5)
    assert world.rubble.sum() == 16 * 32  # one column of the block was wall
    world.edit("drop", 20, 5)
    assert not world.rubble.any()  # built over again
