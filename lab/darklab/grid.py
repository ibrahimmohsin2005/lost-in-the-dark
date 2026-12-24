"""The maze format: 40 x 30 cells of 16 px, and its shareable code.

A code is "1." plus the base64url (unpadded) of 152 bytes: 150 bytes of cells,
row-major, most significant bit first, 1 = free; then start column and start row.
site/src/engine/grid.ts is the TypeScript twin of this module.
"""
import base64
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

COLS, ROWS, CELL = 40, 30, 16
WALL_PX, FREE_PX = 1, 255
_CODE = re.compile(r"1\.[A-Za-z0-9_-]{203}")
_START_RGB = (255, 216, 0)  # the start cell in the authors' PNGs


class MazeError(ValueError):
    """A code or picture that does not describe a valid maze."""


@dataclass(eq=False)
class Maze:
    cells: np.ndarray  # bool [ROWS, COLS], True = free
    start: tuple[int, int]  # (column, row)

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Maze):
            return NotImplemented
        return self.start == other.start and np.array_equal(self.cells, other.cells)


def _checked(maze: Maze) -> Maze:
    cells, (col, row) = maze.cells, maze.start
    if cells[0].any() or cells[-1].any() or cells[:, 0].any() or cells[:, -1].any():
        raise MazeError("the border must be wall")
    if not (0 <= col < COLS and 0 <= row < ROWS):
        raise MazeError("the start is outside the maze")
    if not cells[row, col]:
        raise MazeError("the start is on a wall")
    return maze


def encode(maze: Maze) -> str:
    data = np.packbits(maze.cells.ravel()).tobytes() + bytes(maze.start)
    return "1." + base64.urlsafe_b64encode(data).decode().rstrip("=")


def decode(code: str) -> Maze:
    if not isinstance(code, str) or not _CODE.fullmatch(code):
        raise MazeError("not a maze code")
    data = base64.urlsafe_b64decode(code[2:] + "=")
    bits = np.unpackbits(np.frombuffer(data[:150], dtype=np.uint8))
    maze = _checked(Maze(bits.reshape(ROWS, COLS).astype(bool), (data[150], data[151])))
    # One code per maze: the two unused bits of the last character must be zero.
    if encode(maze) != code:
        raise MazeError("not a maze code")
    return maze


def to_pixels(maze: Maze) -> np.ndarray:
    px = np.where(maze.cells, FREE_PX, WALL_PX).astype(np.uint8)
    return px.repeat(CELL, axis=0).repeat(CELL, axis=1)


def start_px(maze: Maze) -> tuple[int, int]:
    """(x, y) of the robot's first position, the same pixel the authors use."""
    col, row = maze.start
    return col * CELL + 15, row * CELL + 7


def from_png(path: str | Path) -> Maze:
    """Read one of the authors' maze pictures."""
    with Image.open(path) as image:
        gray = np.asarray(image.convert("L"))
        rgb = np.asarray(image.convert("RGB"))
    if gray.shape != (ROWS * CELL, COLS * CELL):
        raise MazeError(f"{path}: not {COLS * CELL} x {ROWS * CELL}")
    blocks = (gray > 150).reshape(ROWS, CELL, COLS, CELL).sum(axis=(1, 3))
    if not np.isin(blocks, (0, CELL * CELL)).all():
        raise MazeError(f"{path}: walls are not on the {CELL} px grid")
    ys, xs = np.nonzero((rgb == _START_RGB).all(axis=2))
    if len(ys) != CELL * CELL:
        raise MazeError(f"{path}: no single start cell")
    col, row = int(xs[0]) // CELL, int(ys[0]) // CELL
    if xs.max() != col * CELL + CELL - 1 or ys.max() != row * CELL + CELL - 1:
        raise MazeError(f"{path}: the start is not on the {CELL} px grid")
    return _checked(Maze(blocks > 0, (col, row)))
