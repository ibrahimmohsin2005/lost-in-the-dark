import numpy as np

from darklab.grid import CELL, COLS, ROWS, Maze
from darklab.world import Belief, World, line_offsets


def open_maze(walls=()) -> Maze:
    """Free inside a one-cell border, plus the given (column, row) walls."""
    cells = np.zeros((ROWS, COLS), dtype=bool)
    cells[1:-1, 1:-1] = True
    for col, row in walls:
        cells[row, col] = False
    return Maze(cells, (2, 2))


def centre(col, row):
    return col * CELL + 8, row * CELL + 8


def test_line_walk_is_the_integer_bresenham():
    assert line_offsets(3, 1).tolist() == [[0, 0], [1, 0], [1, 1], [2, 1], [3, 1]]
    assert line_offsets(0, -2).tolist() == [[0, 0], [0, -1], [0, -2]]
    assert line_offsets(0, 0).tolist() == [[0, 0]]


def test_a_wall_hides_what_is_behind_it():
    world = World(open_maze(walls=[(12, r) for r in range(1, ROWS - 1)]))
    belief = Belief()
    x, y = centre(10, 10)
    belief.sense(world, (x, y))
    assert belief.grid[y, x + 20] == 255
    assert belief.grid[y, 12 * CELL] == 1  # the face of the wall is seen
    assert belief.grid[y, 12 * CELL + 9] == 0  # at most 9 wall pixels deep
    assert (belief.grid[:, 13 * CELL:] == 0).all()


def test_range_stops_at_80_px():
    belief = Belief()
    x, y = centre(20, 15)
    belief.sense(World(open_maze()), (x, y))
    assert belief.grid[y, x + 79] == 255
    assert belief.grid[y, x + 81] == 0
    ys, xs = np.nonzero(belief.grid)
    assert ((xs - x) ** 2 + (ys - y) ** 2).max() <= 81**2


def test_sense_returns_true_only_when_a_known_pixel_changed():
    world, belief = World(open_maze()), Belief()
    pos = centre(10, 10)
    assert belief.sense(world, pos) is False  # everything was unknown
    assert belief.sense(world, pos) is False
    assert belief.sense(world, centre(13, 10)) is False  # only new pixels
    assert world.edit("drop", 12, 9)
    assert belief.sense(world, pos) is True
    assert belief.sense(world, pos) is False


def test_segment_clear_is_false_across_a_wall_one_cell_thick():
    world = World(open_maze(walls=[(10, r) for r in range(1, ROWS - 1)]))
    assert world.segment_clear(centre(8, 5), centre(9, 5))
    assert not world.segment_clear(centre(9, 5), centre(11, 5))
    assert not world.segment_clear(centre(11, 5), centre(9, 7))
    assert not world.segment_clear(centre(9, 5), centre(10, 5))  # ends in the wall


def test_drop_is_2_by_2_cells_and_smash_clears_2_by_2_cells():
    maze = open_maze()
    world = World(maze)
    assert world.edit("drop", 5, 6) is True
    wall = world.pixels == 1
    assert wall[6 * CELL:8 * CELL, 5 * CELL:7 * CELL].all()
    assert wall.sum() - (World(maze).pixels == 1).sum() == (2 * CELL) ** 2
    assert world.edit("drop", 5, 6) is False  # nothing changes
    assert world.edit("smash", 5, 6) is True
    assert np.array_equal(world.pixels, World(maze).pixels)
    assert world.edit("smash", 5, 6) is False
    assert maze.cells[6, 5]  # the caller's maze is untouched


def test_edits_never_touch_the_outer_border():
    world = World(open_maze())
    for c, r in [(0, 5), (5, 0), (COLS - 2, 5), (5, ROWS - 2), (-1, 5), (COLS, ROWS)]:
        assert world.edit("smash", c, r) is False
        assert world.edit("drop", c, r) is False
    assert np.array_equal(world.pixels, World(open_maze()).pixels)
    assert world.edit("drop", COLS - 3, ROWS - 3) is True
    assert world.edit("drop", 1, 1) is True


def test_reachable_is_the_4_connected_free_region():
    world = World(open_maze(walls=[(10, r) for r in range(1, ROWS - 1)]))
    reach = world.reachable(centre(2, 2))
    assert reach[centre(9, 2)[::-1]] and not reach[centre(11, 2)[::-1]]
    assert world.edit("smash", 9, 1)  # clears columns 9 and 10
    assert world.reachable(centre(2, 2))[centre(11, 2)[::-1]]


def test_frontiers_are_free_quarter_blocks_beside_the_unknown():
    belief = Belief()
    assert belief.frontiers().shape == (0, 2)
    belief.sense(World(open_maze()), centre(20, 15))
    points = belief.frontiers()
    assert len(points) > 0 and (points % 4 == 0).all()
    assert points.tolist() == sorted(points.tolist())  # by x, then y
    for x, y in points:
        assert (belief.grid[y:y + 4, x:x + 4] == 255).all()
        assert (belief.grid[y - 4:y + 8, x - 4:x + 8] == 0).any()


def test_bump_writes_only_the_first_wall_pixel_of_the_walk():
    world = World(open_maze(walls=[(12, r) for r in range(1, ROWS - 1)]))
    belief = Belief()
    y = centre(10, 10)[1]
    belief.bump(world, (12 * CELL - 5, y), (13 * CELL + 8, y))
    assert np.argwhere(belief.grid != 0).tolist() == [[y, 12 * CELL]]
    assert belief.grid[y, 12 * CELL] == 1


def test_bump_does_nothing_on_a_clear_walk():
    belief = Belief()
    belief.bump(World(open_maze()), centre(5, 5), centre(8, 5))
    assert not belief.grid.any()
