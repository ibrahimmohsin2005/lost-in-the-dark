"""The real maze, what a robot knows about it, and the two walks over pixels.

The TypeScript port (site/src/engine/world.ts) must reproduce this exactly, so
everything here is integer arithmetic. Positions are (x, y) pixels and arrays
are indexed [y, x]. Pixel codes: 0 unknown, 1 wall, 255 free.

Line walk (line_offsets), from (0, 0) to (dx, dy):
    ax, ay = |dx|, |dy|;  error = ax - ay;  x = y = 0
    emit (x, y); until (x, y) == (dx, dy):
        if error > 0: x += sign(dx); error -= 2 * ay
        else:         y += sign(dy); error += 2 * ax
        emit (x, y)
One axis moves per step, so it has |dx| + |dy| + 1 pixels, and the walk from a to
b need not visit the same pixels as the walk from b to a. A segment is clear
when every pixel of the walk, both ends included, is free.

Bump (Belief.bump), after a refused move: walk the line from the robot to the
target and write the first pixel that is wall in the real maze into the belief
as wall. Nothing else changes, and nothing happens if the walk meets no wall.

Ray cast (Belief.sense): 720 rays of length R, 80 px (100 in one evaluation of
HDPlanner). Ray i ends at
    (x + round(R cos(i pi / 360)), y + round(R sin(i pi / 360)))
(for both R, no value is within 0.003 of a rounding tie). Walk the line with walls = 0; for
each pixel, in this order:
    1. outside the map: stop
    2. if it is wall: walls += 1, and stop if walls == 10
    3. if it is not wall and walls > 0: stop
    4. if it is the ray's end: stop
    5. copy the real pixel into the belief
So the end pixel is never revealed, and a ray sees at most 9 wall pixels.

Scale 2 (HDPlanner's sensor, as its authors built it): the same ray cast runs on
the half-size real map (320 x 240; a half pixel is wall if any of its four
pixels is wall) from (x // 2, y // 2) with length R // 2, and each half pixel it
copies is written to all four belief pixels. So it sees 9 half pixels into walls.

Derived from sensor.py and env.py of ARiADNE, Copyright (c) 2023 MARMot Lab @
NUS-ME, MIT licence (see LICENSE-MARMot.txt).
"""
import math
from functools import cache

import numpy as np
from scipy import ndimage

from darklab.grid import CELL, COLS, FREE_PX, ROWS, WALL_PX, Maze, to_pixels

UNKNOWN_PX = 0
SENSOR_RANGE = 80
RAYS = 720
MAX_WALL_PIXELS = 10
BLOCK = 4  # frontiers are found on a map downsampled by this
HEIGHT, WIDTH = ROWS * CELL, COLS * CELL

_SPAN = 2 * SENSOR_RANGE + 1
# Every walk with |dx|, |dy| <= SENSOR_RANGE, filled when first asked for and
# padded by repeating its last pixel.
_table = np.zeros((_SPAN * _SPAN, 2 * SENSOR_RANGE + 1, 2), dtype=np.int16)
_length = np.zeros(_SPAN * _SPAN, dtype=np.int64)


def line_offsets(dx: int, dy: int) -> np.ndarray:
    """The pixels [L, 2] of the walk from (0, 0) to (dx, dy), both included."""
    ax, ay = abs(dx), abs(dy)
    sx, sy = (1 if dx > 0 else -1), (1 if dy > 0 else -1)
    error, x, y = ax - ay, 0, 0
    points = [(0, 0)]
    for _ in range(ax + ay):
        if error > 0:
            x += sx
            error -= 2 * ay
        else:
            y += sy
            error += 2 * ax
        points.append((x, y))
    return np.array(points, dtype=np.int64)


def _walks(deltas: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Offsets [n, L, 2] and lengths [n] of the walks to each delta."""
    if np.abs(deltas).max(initial=0) > SENSOR_RANGE:
        raise ValueError("line longer than the sensor range")
    keys = (deltas[:, 0] + SENSOR_RANGE) * _SPAN + deltas[:, 1] + SENSOR_RANGE
    for key in np.unique(keys[_length[keys] == 0]):
        dx, dy = divmod(int(key), _SPAN)
        walk = line_offsets(dx - SENSOR_RANGE, dy - SENSOR_RANGE)
        _table[key, :len(walk)] = walk
        _table[key, len(walk):] = walk[-1]
        _length[key] = len(walk)
    lengths = _length[keys]
    return _table[keys, :lengths.max(initial=1)].astype(np.int64), lengths


def segments_clear(free: np.ndarray, starts: np.ndarray, ends: np.ndarray) -> np.ndarray:
    """For each start -> end pair, whether the whole walk is on `free` pixels.

    Both ends must be inside the map and at most SENSOR_RANGE apart per axis.
    """
    if not len(starts):
        return np.zeros(0, dtype=bool)
    walks, _ = _walks(ends - starts)
    xy = walks + starts[:, None, :]
    return free[xy[..., 1], xy[..., 0]].all(axis=1)


@cache
def _rays(reach: int) -> tuple[np.ndarray, np.ndarray]:
    """Offsets [RAYS, L, 2] of the rays and the mask of the pixels before each end."""
    angles = [i * math.pi / (RAYS / 2) for i in range(RAYS)]
    walks = [line_offsets(round(reach * math.cos(a)), round(reach * math.sin(a))) for a in angles]
    longest = max(len(walk) for walk in walks)
    offsets = np.stack([np.pad(walk, ((0, longest - len(walk)), (0, 0)), "edge") for walk in walks])
    lengths = np.array([len(walk) for walk in walks])
    return offsets, np.arange(longest)[None, :] < lengths[:, None] - 1


def frontier_points(free: np.ndarray, unknown: np.ndarray) -> np.ndarray:
    """The frontier pixels [n, 2] of a map as (x, y), ordered by x then y.

    A frontier is free with 2 to 7 unknown among its 8 neighbours (outside the
    map does not count).
    """
    pad = np.pad(unknown.astype(np.int64), 1)
    near = sum(
        pad[1 + dy:pad.shape[0] - 1 + dy, 1 + dx:pad.shape[1] - 1 + dx]
        for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dx or dy
    )
    return np.argwhere((free & (near > 1) & (near < 8)).T)


class World:
    """The real maze, which the audience can edit while a race runs."""

    def __init__(self, maze: Maze) -> None:
        self.pixels = to_pixels(maze)
        self._labels: np.ndarray | None = None

    def edit(self, kind: str, c: int, r: int) -> bool:
        """Drop or smash the 2 x 2 cells with top-left cell (c, r).

        False, and nothing happens, if the block would reach the outer border or
        would not change any pixel.
        """
        if kind not in ("drop", "smash"):
            raise ValueError(f"unknown edit: {kind}")
        if not (1 <= c <= COLS - 3 and 1 <= r <= ROWS - 3):
            return False
        block = self.pixels[r * CELL:(r + 2) * CELL, c * CELL:(c + 2) * CELL]
        value = WALL_PX if kind == "drop" else FREE_PX
        if (block == value).all():
            return False
        block[:] = value
        self._labels = None
        return True

    def segment_clear(self, a: tuple[int, int], b: tuple[int, int]) -> bool:
        """Whether the walk from a to b stays on free pixels of the real maze."""
        if not all(0 <= x < WIDTH and 0 <= y < HEIGHT for x, y in (a, b)):
            return False
        xy = line_offsets(b[0] - a[0], b[1] - a[1]) + a
        return bool((self.pixels[xy[:, 1], xy[:, 0]] == FREE_PX).all())

    def reachable(self, pos: tuple[int, int]) -> np.ndarray:
        """Mask of the free pixels 4-connected to `pos`."""
        if self._labels is None:
            self._labels = ndimage.label(self.pixels == FREE_PX)[0]
        label = self._labels[pos[1], pos[0]]
        return (self._labels == label) & (label != 0)


class Belief:
    """What one robot has seen so far."""

    def __init__(self, sensor_px: int = SENSOR_RANGE, scale: int = 1) -> None:
        self.sensor_px, self.scale = sensor_px, scale
        self.grid = np.full((HEIGHT, WIDTH), UNKNOWN_PX, dtype=np.uint8)

    def sense(self, world: World, pos: tuple[int, int]) -> bool:
        """Look around from `pos`. True if an already known pixel changed."""
        scale = self.scale
        pixels = world.pixels
        if scale > 1:  # WALL_PX < FREE_PX, so the minimum is "wall if any"
            pixels = pixels.reshape(HEIGHT // scale, scale, WIDTH // scale, scale).min(axis=(1, 3))
        height, width = pixels.shape
        walks, before_end = _rays(self.sensor_px // scale)
        xs = walks[..., 0] + pos[0] // scale
        ys = walks[..., 1] + pos[1] // scale
        inside = (xs >= 0) & (xs < width) & (ys >= 0) & (ys < height)
        real = pixels[ys.clip(0, height - 1), xs.clip(0, width - 1)]
        wall = inside & (real == WALL_PX)
        walls = wall.cumsum(axis=1)
        stop = ~inside | (wall & (walls >= MAX_WALL_PIXELS)) | (~wall & (walls > 0))
        seen = before_end & ~np.logical_or.accumulate(stop, axis=1)
        x, y, value = xs[seen], ys[seen], real[seen]
        if scale > 1:
            step = np.arange(scale)
            x = (x[:, None, None] * scale + step[None, None, :]).repeat(scale, axis=1).ravel()
            y = (y[:, None, None] * scale + step[None, :, None]).repeat(scale, axis=2).ravel()
            value = value.repeat(scale * scale)
        old = self.grid[y, x]
        changed = bool(((old != UNKNOWN_PX) & (old != value)).any())
        self.grid[y, x] = value
        return changed

    def bump(self, world: World, a: tuple[int, int], b: tuple[int, int]) -> None:
        """Feel the wall that stopped a move from a to b (both inside the map)."""
        xy = line_offsets(b[0] - a[0], b[1] - a[1]) + a
        hits = np.nonzero(world.pixels[xy[:, 1], xy[:, 0]] == WALL_PX)[0]
        if len(hits):
            x, y = xy[hits[0]]
            self.grid[y, x] = WALL_PX

    def frontiers(self) -> np.ndarray:
        """Frontier points [n, 2], ordered by x then y.

        The belief is downsampled by 4: a block is wall if any pixel is wall,
        else unknown if any is unknown, else free. A frontier (frontier_points)
        is a block; its point is its top-left pixel.
        """
        blocks = self.grid.reshape(HEIGHT // BLOCK, BLOCK, WIDTH // BLOCK, BLOCK)
        wall = (blocks == WALL_PX).any(axis=(1, 3))
        unknown = (blocks == UNKNOWN_PX).any(axis=(1, 3)) & ~wall
        return frontier_points(~wall & ~unknown, unknown) * BLOCK
