import json
from collections import Counter

import numpy as np
import pytest

from conftest import LAB, REPO
from darklab.gallery import build_gallery, choose_eval_ids
from darklab.grid import decode, from_png

GALLERY = REPO / "site" / "public" / "data" / "gallery.json"
EVAL_IDS = LAB / "eval" / "eval_ids.json"


@pytest.fixture(scope="module")
def gallery():
    return json.loads(GALLERY.read_text())


@pytest.fixture(scope="module")
def mazes(gallery):
    return [decode(entry["code"]) for entry in gallery]


def test_ids_and_levels(gallery):
    assert [e["id"] for e in gallery] == list(range(1, 121))
    assert [e["level"] for e in gallery] == ["Easy"] * 40 + ["Medium"] * 40 + ["Hard"] * 40
    assert all(set(e) == {"id", "level", "code"} for e in gallery)


def test_mazes_are_unique(gallery, mazes):
    assert len({e["code"] for e in gallery}) == 120
    assert len({m.cells.tobytes() for m in mazes}) == 120


def test_sorted_by_size_within_each_level(mazes):
    for first in (0, 40, 80):
        sizes = [int(m.cells.sum()) for m in mazes[first:first + 40]]
        assert sizes == sorted(sizes)


def test_every_free_cell_is_reachable(mazes):
    for number, maze in enumerate(mazes, 1):
        col, row = maze.start
        seen, queue = {(row, col)}, [(row, col)]
        while queue:
            r, c = queue.pop()
            for nr, nc in ((r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)):
                if maze.cells[nr, nc] and (nr, nc) not in seen:
                    seen.add((nr, nc))
                    queue.append((nr, nc))
        assert len(seen) == maze.cells.sum(), f"maze {number}"


def test_no_one_wide_cells(mazes):
    for number, maze in enumerate(mazes, 1):
        c = maze.cells
        square = c[:-1, :-1] & c[1:, :-1] & c[:-1, 1:] & c[1:, 1:]
        covered = np.zeros_like(c)
        for dy in (0, 1):
            for dx in (0, 1):
                covered[dy:29 + dy, dx:39 + dx] |= square
        assert not (c & ~covered).any(), f"maze {number}"


def test_eval_set_is_separate(maps, mazes):
    names = json.loads(EVAL_IDS.read_text())["mazes"]
    assert len(names) == len(set(names)) == 300
    used_early = sorted((p.name for p in (maps / "test").glob("*.png")), reverse=True)[:30]
    assert not set(names) & set(used_early)

    # Compared by content: the authors' `test` folder repeats mazes under other names.
    seen = {m.cells.tobytes() for m in mazes}
    seen |= {from_png(p).cells.tobytes() for p in (maps / "complex").glob("*.png")}
    seen |= {from_png(maps / "test" / n).cells.tobytes() for n in used_early}
    held_out = Counter(from_png(maps / "test" / n).cells.tobytes() for n in names)
    assert not set(held_out) & seen
    assert max(held_out.values()) == 1


def test_committed_files_are_reproducible(maps, gallery):
    built = build_gallery(maps)
    assert built == gallery
    assert choose_eval_ids(maps, built) == json.loads(EVAL_IDS.read_text())
