import base64
import json

import numpy as np
import pytest
from PIL import Image

from conftest import REPO
from darklab.grid import Maze, MazeError, decode, encode, from_png, start_px, to_pixels

FIXTURE = REPO / "site" / "tests" / "fixtures" / "codes.json"


def room(start=(1, 1)) -> Maze:
    cells = np.zeros((30, 40), dtype=bool)
    cells[1:5, 1:6] = True
    return Maze(cells, start)


def pack(cells: np.ndarray, col: int, row: int) -> str:
    """A code built by hand, so that bad contents can be expressed."""
    data = np.packbits(cells.ravel()).tobytes() + bytes([col, row])
    return "1." + base64.urlsafe_b64encode(data).decode().rstrip("=")


def test_code_layout():
    cells = room().cells
    code = encode(room((3, 2)))
    assert code == pack(cells, 3, 2)
    assert len(code) == 2 + 203
    data = base64.urlsafe_b64decode(code[2:] + "=")
    assert len(data) == 152
    # Row-major, most significant bit first: cell (row 1, col 1) is bit 41.
    assert data[5] == 0b01111100
    assert data[150:] == bytes([3, 2])


def test_round_trip_on_vendor_mazes(maps):
    files = [f for k in ("easy", "medium", "complex", "test") for f in sorted((maps / k).glob("*.png"))[:5]]
    assert len(files) == 20
    for f in files:
        maze = from_png(f)
        assert decode(encode(maze)) == maze, f.name


def test_pixels_and_start():
    maze = room((3, 2))
    px = to_pixels(maze)
    assert px.shape == (480, 640) and px.dtype == np.uint8
    assert set(np.unique(px)) == {1, 255}
    assert (px[16:80, 16:96] == 255).all()
    assert (px == 255).sum() == maze.cells.sum() * 256
    assert start_px(maze) == (63, 39)


@pytest.mark.parametrize("folder", ["easy", "medium", "complex"])
def test_from_png_matches_every_file(maps, folder):
    files = sorted((maps / folder).glob("*.png"))
    assert len(files) == 100
    for f in files:
        gray = np.asarray(Image.open(f).convert("L"))
        maze = from_png(f)
        assert np.array_equal(to_pixels(maze) == 255, gray > 150), f.name
        rgb = np.asarray(Image.open(f).convert("RGB"))
        rows, cols = np.nonzero((rgb == (255, 216, 0)).all(axis=2))
        # The authors start the robot at the 128th start pixel, in row-major order.
        assert start_px(maze) == (cols[127], rows[127]), f.name


def bad_codes():
    good = encode(room())
    cells = room().cells
    open_border = cells.copy()
    open_border[0, 3] = True
    right_border = cells.copy()
    right_border[3, 39] = True
    return {
        "empty": "",
        "wrong prefix": "2." + good[2:],
        "no prefix": good[2:],
        "too short": good[:-1],
        "too long": good + "A",
        "padded": good + "=",
        "bad character": good[:-2] + "!" + good[-1],
        "standard base64 character": good[:10] + "+" + good[11:],
        "trailing newline": good + "\n",
        "unused bits set": good[:-1] + chr(ord(good[-1]) + 1),
        "start on a wall": pack(cells, 10, 10),
        "start column out of range": pack(cells, 40, 1),
        "start row out of range": pack(cells, 1, 30),
        "open top border": pack(open_border, 1, 1),
        "open right border": pack(right_border, 1, 1),
    }


@pytest.mark.parametrize("name", list(bad_codes()))
def test_decode_rejects(name):
    with pytest.raises(MazeError):
        decode(bad_codes()[name])


def test_decode_rejects_non_strings():
    for value in (None, 7, b"1.AAAA"):
        with pytest.raises(MazeError):
            decode(value)


def test_shared_fixture_is_current(maps):
    entries = json.loads(FIXTURE.read_text())
    assert len(entries) == 20
    for e in entries:
        maze = from_png(maps / e["file"])
        assert e["code"] == encode(maze)
        assert tuple(e["start"]) == maze.start
        assert e["rows"] == ["".join(".#"[not free] for free in row) for row in maze.cells]
