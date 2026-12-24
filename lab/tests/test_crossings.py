"""The wall bug, in the reference engine: no explorer's move may cross a wall.

The checker shares nothing with the engine. It keeps its own walls, per cell,
from the maze as drawn and the edits that took effect, and samples the straight
line of every move.
"""
import json
import math
import multiprocessing
import random
from collections import Counter
from functools import cache
from pathlib import Path

import pytest

from darklab import robots
from darklab.grid import Maze, decode
from darklab.world import World

GALLERY = Path(__file__).resolve().parents[2] / "site" / "public" / "data" / "gallery.json"
ROBOTS = ("ariadne", "large", "hdplanner")
RACES = 300
STEP = 0.5  # px between samples


def narrow_maze(rng: random.Random) -> Maze:
    """Corridors one cell wide, as a hand-edited link may hold."""
    import numpy as np
    cells = np.zeros((30, 40), bool)
    c, r = start = rng.randint(2, 37), rng.randint(2, 27)
    cells[r, c] = True
    while cells.sum() < 320:
        dc, dr = rng.choice(((1, 0), (-1, 0), (0, 1), (0, -1)))
        for _ in range(rng.randint(2, 7)):
            c, r = min(38, max(1, c + dc)), min(28, max(1, r + dr))
            cells[r, c] = True
    return Maze(cells, start)


class Walls:
    def __init__(self, maze: Maze) -> None:
        self.wall = [[not free for free in row] for row in maze.cells]

    def edit(self, pos: tuple[int, int], edit: dict) -> None:
        """The rules of an edit, written out again: inside the border, no drop within 14 px."""
        c, r = edit["c"], edit["r"]
        if not (1 <= c <= 37 and 1 <= r <= 27):
            return
        if edit["kind"] == "drop":
            gap = [max(low * 16 - p, 0, p - (low * 16 + 31)) for p, low in zip(pos, (c, r))]
            if gap[0] ** 2 + gap[1] ** 2 <= 14 * 14:
                return
        for row in (r, r + 1):
            for col in (c, c + 1):
                self.wall[row][col] = edit["kind"] == "drop"

    def is_wall(self, x: int, y: int) -> bool:
        return self.wall[y // 16][x // 16]

    def crosses(self, a: tuple[int, int], b: tuple[int, int]) -> bool:
        """Whether the line between the two pixel centres enters a wall or squeezes between two."""
        n = max(1, math.ceil(math.dist(a, b) / STEP))
        last = a
        for i in range(n + 1):
            p = [u + 0.5 + (v - u) * i / n for u, v in zip(a, b)]
            # Inside a wall: every pixel that touches the point is one.
            xs, ys = ([round(v) - 1, round(v)] if abs(v - round(v)) < 1e-9 else [math.floor(v)] for v in p)
            if all(self.is_wall(x, y) for x in xs for y in ys):
                return True
            now = (math.floor(p[0]), math.floor(p[1]))
            if now[0] != last[0] and now[1] != last[1] and self.is_wall(now[0], last[1]) \
                    and self.is_wall(last[0], now[1]):
                return True
            last = now
        return False


def crossings(maze: Maze, edits: list[dict], path: list[tuple[int, int]]) -> int:
    """Steps of the path that go through a wall as it stood at the time."""
    walls, found = Walls(maze), 0
    for step, (a, b) in enumerate(zip(path, path[1:])):
        for edit in edits:
            if edit["step"] == step:
                walls.edit(a, edit)
        found += walls.crosses(a, b)
    return found


class Saboteur:
    """The real policy, plus edits aimed at where the robot has just chosen to go."""

    def __init__(self, policy, rng: random.Random, edits: list[dict], count: int) -> None:
        self.policy, self.rng, self.edits, self.left = policy, rng, edits, count
        self.step = 0

    def choose(self, graph) -> int:
        node = self.policy.choose(graph)
        self.step += 1
        if self.left and self.rng.random() < 0.25:
            self.left -= 1
            here, there = graph.nodes[graph.current], graph.nodes[node]
            kind = "drop" if self.rng.random() < 0.65 else "smash"
            # On the way on: at the target, or past it in the same direction.
            aim = there + (there - here) * self.rng.choice((0, 0.5, 1))
            if kind == "smash":
                aim = there + [self.rng.randint(-80, 80), self.rng.randint(-80, 80)]
            c, r = (int(v) // 16 - self.rng.randint(0, 1) for v in aim)
            self.edits.append({"step": self.step, "kind": kind, "c": c, "r": r})
        return node


@cache
def policy(robot_id: str) -> robots.Policy:
    return robots.Policy(robot_id)


def changed_race(seed: int) -> tuple[str, int, int, int, str]:
    rng = random.Random(seed)
    robot_id = ROBOTS[seed % len(ROBOTS)]
    gallery = json.loads(GALLERY.read_text())
    maze = narrow_maze(rng) if rng.random() < 0.15 else decode(rng.choice(gallery)["code"])
    edits: list[dict] = []
    saboteur = Saboteur(policy(robot_id), rng, edits, rng.randint(4, 8))
    trace = robots.run_race(robot_id, maze, edits, policy=saboteur)
    return robot_id, crossings(maze, edits, trace.path), trace.refused, len(edits), trace.end


@pytest.mark.slow
def test_no_move_crosses_a_wall_in_300_changed_races():
    with multiprocessing.get_context("spawn").Pool(6) as pool:
        results = pool.map(changed_race, range(RACES), chunksize=3)
    print(f"\n{'robot':<11}{'races':>6}{'crossings':>11}{'refused':>9}{'edits':>7}  ends")
    for robot_id in ROBOTS:
        mine = [r for r in results if r[0] == robot_id]
        ends = dict(Counter(r[4] for r in mine))
        print(f"{robot_id:<11}{len(mine):>6}{sum(r[1] for r in mine):>11}{sum(r[2] for r in mine):>9}"
              f"{sum(r[3] for r in mine):>7}  {ends}")
    print(f"crossings: {sum(r[1] for r in results)}")
    assert sum(r[1] for r in results) == 0
    assert sum(r[3] for r in results) >= 4 * RACES / 2


class Blocker:
    """The real policy; while it decides, a block lands on the way it is about to choose."""

    def __init__(self, policy, rng: random.Random, edits: list[dict]) -> None:
        self.policy, self.rng, self.edits = policy, rng, edits
        self.world = None  # the race's own, once it has made one
        self.step = 0

    def choose(self, graph) -> int:
        node = self.policy.choose(graph)
        here, there = graph.nodes[graph.current], graph.nodes[node]
        if self.rng.random() < 0.3:
            x, y = (int(v) for v in there)
            edit = {"step": self.step, "kind": "drop",
                    "c": x // 16 - self.rng.randint(0, 1), "r": y // 16 - self.rng.randint(0, 1)}
            if not robots._near_block(tuple(here.tolist()), edit["c"], edit["r"]):
                self.world.edit("drop", edit["c"], edit["r"])
                self.edits.append(edit)
        self.step += 1
        return node


def blocked_race(seed: int, monkeypatch) -> tuple[str, int, int]:
    rng = random.Random(seed)
    robot_id = ROBOTS[seed % len(ROBOTS)]
    maze = decode(rng.choice(json.loads(GALLERY.read_text()))["code"])
    edits: list[dict] = []
    blocker = Blocker(policy(robot_id), rng, edits)

    class Watched(World):
        def __init__(self, maze: Maze) -> None:
            super().__init__(maze)
            blocker.world = self

    monkeypatch.setattr(robots, "World", Watched)
    trace = robots.run_race(robot_id, maze, policy=blocker)
    # Decisions are counted as the race counts them: no edit is left for later, so none waits.
    return robot_id, crossings(maze, edits, trace.path), trace.refused


@pytest.mark.slow
def test_the_referee_refuses_moves_blocked_while_they_were_chosen(monkeypatch):
    results = [blocked_race(seed, monkeypatch) for seed in range(30)]
    print(f"\nrefused: {sum(r[2] for r in results)}, crossings: {sum(r[1] for r in results)}")
    for robot_id in ROBOTS:
        assert sum(r[2] for r in results if r[0] == robot_id) > 0
    assert sum(r[1] for r in results) == 0


def test_the_checker_reports_a_crossing_when_the_referee_is_off(monkeypatch):
    from test_world import open_maze

    class Through:
        def choose(self, graph):
            graph.nodes[graph.neighbours[0]] = (111, 39)  # behind the wall
            return graph.neighbours[0]

    maze = open_maze(walls=[(4, r) for r in range(1, 12)])
    on = robots.run_race("ariadne", maze, limit=3, policy=Through())
    assert crossings(maze, [], on.path) == 0 and on.refused == 3
    monkeypatch.setattr(robots.World, "segment_clear", lambda *_: True)
    off = robots.run_race("ariadne", maze, limit=3, policy=Through())
    assert crossings(maze, [], off.path) > 0


def test_the_checker_sees_a_block_dropped_on_the_path():
    maze = decode(json.loads(GALLERY.read_text())[0]["code"])
    maze.cells[1:29, 1:39] = True
    drop = {"step": 0, "kind": "drop", "c": 5, "r": 2}
    assert crossings(maze, [drop], [(47, 39), (130, 39)]) == 1
    assert crossings(maze, [drop | {"step": 1}], [(47, 39), (130, 39)]) == 0
