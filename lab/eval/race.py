"""One evaluation race: darklab's run_race under the site's win rule, or the mapped one.

run_race itself is used unchanged. The one difference is which free region has to
be seen: run_race takes the region the explorer stands in, so a block that seals
it into a small pocket would win the race for it. The site (race.ts, ruling R24)
takes the largest region that holds any of what could be reached at the start.
run_race asks its World for that region, so a World that answers as the site does
is all it takes. Unedited mazes race exactly as before.

Two finish rules, both at most EXPLORED_LEFT pixels unseen of that region:
  strict: every pixel of it counts.
  mapped: rubble does not count, that is any pixel that has been wall, whether
      drawn in the maze or dropped during the race, was then smashed and is still
      open. So floor that was dropped on and smashed again does not count either
      (possible only where drops and smashes are mixed). Ground beyond a smashed
      wall counts as before. (Ruling R32, added after the first results.)
"""
import numpy as np
from scipy import ndimage

from darklab import robots
from darklab.graph_beacon import SPACING, half_maps
from darklab.graph_uniform import build_uniform
from darklab.grid import Maze, start_px
from darklab.world import FREE_PX, HEIGHT, WALL_PX, WIDTH, Belief, World, frontier_points, segments_clear

EXPLORED_LEFT = robots.EXPLORED_LEFT
RULES = ("mapped", "strict")  # the main one first


class LiveWorld(World):
    def __init__(self, maze: Maze, rule: str = "mapped") -> None:
        if rule not in RULES:
            raise ValueError(f"unknown rule: {rule}")
        super().__init__(maze)
        self.rule = rule
        x, y = start_px(maze)
        self._start_region = World.reachable(self, (x, y))
        self.edits_changed = self.edits_tried = 0
        self.plain_would_win = False
        self.belief: Belief | None = None
        # Ground that has been wall (drawn or dropped), was smashed and is open.
        self.rubble = np.zeros(self.pixels.shape, dtype=bool)

    def edit(self, kind: str, c: int, r: int) -> bool:
        before = self.pixels.copy()
        changed = super().edit(kind, c, r)
        self.rubble |= (before == WALL_PX) & (self.pixels == FREE_PX)
        self.rubble &= self.pixels == FREE_PX
        self.edits_tried += 1
        self.edits_changed += changed
        return changed

    def main_region(self) -> np.ndarray:
        """The largest free region now that holds any of the start's first region."""
        if self._labels is None:
            self._labels = ndimage.label(self.pixels == FREE_PX)[0]
        sizes = np.bincount(self._labels.ravel())
        wanted = np.unique(self._labels[self._start_region])
        wanted = wanted[wanted > 0]
        if not len(wanted):
            return np.zeros(self.pixels.shape, dtype=bool)
        return self._labels == wanted[np.argmax(sizes[wanted])]

    def required(self, region: np.ndarray | None = None) -> np.ndarray:
        """What of `region` (the main one by default) has to be seen."""
        region = self.main_region() if region is None else region
        return region & ~self.rubble if self.rule == "mapped" else region

    def reachable(self, pos: tuple[int, int]) -> np.ndarray:
        """What run_race checks against the belief to decide `explored`."""
        main = self.main_region()
        if self.belief is not None and not main[pos[1], pos[0]]:
            own = self.required(World.reachable(self, pos))
            self.plain_would_win |= bool(np.count_nonzero(own & (self.belief.grid != FREE_PX)) <= EXPLORED_LEFT)
        return self.required(main)


def why_stopped(world: LiveWorld, belief: Belief, pos: tuple[int, int]) -> str:
    """Why a stopped explorer's unseen ground got no move.

    sealed_off: the explorer is walled off from the region it has to see.
    behind_gone_wall: all but a finished race's worth of the unseen ground lies
        past walls its map still shows and that are no longer there.
    open_route: unseen ground can be reached on ground its map does not mark as
        wall, and still no point of its graph saw enough new frontier.
    """
    main = world.main_region()
    if not main[pos[1], pos[0]]:
        return "sealed_off"
    labels = ndimage.label((world.pixels == FREE_PX) & (belief.grid != WALL_PX))[0]
    open_ground = labels == labels[pos[1], pos[0]]
    left = np.count_nonzero(world.required() & open_ground & (belief.grid != FREE_PX))
    return "behind_gone_wall" if left <= EXPLORED_LEFT else "open_route"


def best_frontier_count(robot_id: str, belief: Belief, pos: tuple[int, int], path: list,
                        sensor_px: int) -> int:
    """The most frontier points any unvisited graph point sees, before the
    model's own threshold throws small counts away (below 3 for ARiADNE, 5 for
    Large-Scale, 4 for ours, 2 for HDPlanner)."""
    visited = set(path)
    if robot_id != "hdplanner":
        return int(build_uniform(belief, pos, visited, 0).utility.max(initial=0))
    # build_beacon applies its threshold itself, so count as it does (graph_beacon).
    free, unknown = half_maps(belief.grid)
    xs, ys = (np.arange(o % SPACING, size, SPACING) for o, size in zip(pos, (WIDTH, HEIGHT)))
    nodes = np.array([(x, y) for x in xs.tolist() for y in ys.tolist()
                      if free[y // 2, x // 2] and (x, y) not in visited], dtype=np.int64).reshape(-1, 2)
    frontiers = frontier_points(free, unknown)
    half = nodes // 2
    d2 = ((half[:, None, :] - frontiers[None, :, :]) ** 2).sum(axis=2)
    node, frontier = np.nonzero(25 * d2 < 4 * sensor_px**2)
    seen = segments_clear(free, half[node], frontiers[frontier])
    return int(np.bincount(node[seen], minlength=len(nodes)).max(initial=0))


def one_race(robot_id: str, maze: Maze, edits: list[dict], sensor_px: int = 80,
             policy: "robots.Policy | None" = None, *, rule: str = "mapped",
             min_utility: int | None = None) -> dict:
    """The record of one race, as eval/results/*.json keeps it. `min_utility`
    replaces the model's own, for this race only (not for hdplanner)."""
    made: dict = {}

    class RecordedWorld(LiveWorld):
        def __init__(self, maze: Maze) -> None:
            super().__init__(maze, rule)
            made["world"] = self

    class RecordedBelief(Belief):
        def __init__(self, *args) -> None:
            super().__init__(*args)
            made["belief"] = made["world"].belief = self

    before = robots.World, robots.Belief, robots.build_uniform
    robots.World, robots.Belief = RecordedWorld, RecordedBelief
    if min_utility is not None:
        build = before[2]
        robots.build_uniform = lambda belief, pos, visited, _: build(belief, pos, visited, min_utility)
    try:
        trace = robots.run_race(robot_id, maze, edits, policy=policy, sensor_px=sensor_px)
    finally:
        robots.World, robots.Belief, robots.build_uniform = before
    world, belief = made["world"], made["belief"]
    main = world.required()
    due = sum(edit["step"] <= trace.steps for edit in edits)
    stopped = trace.end == "stopped"
    return {
        "end": trace.end, "distance": trace.distance, "steps": trace.steps, "refused": trace.refused,
        "stuck_at": trace.stuck_at, "area": trace.area,
        "coverage": float(np.count_nonzero(world.main_region() & (belief.grid == FREE_PX))
                          / max(1, np.count_nonzero(world.main_region()))),
        "plain_would_win": world.plain_would_win,
        "edits_due": due, "edits_changed": world.edits_changed, "edits_skipped": due - world.edits_tried,
        "why": why_stopped(world, belief, trace.path[-1]) if stopped else None,
        "unseen_px": int(np.count_nonzero(main & (belief.grid != FREE_PX))),
        # The unseen ground that was never rubble: what lies beyond the walls that went.
        "unseen_beyond_rubble_px": int(np.count_nonzero(main & (belief.grid != FREE_PX) & ~world.rubble)),
        "best_frontiers": (best_frontier_count(robot_id, belief, trace.path[-1], trace.path, sensor_px)
                           if stopped else None),
    }
