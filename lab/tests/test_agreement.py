"""Our rewrite must not change the science.

The authors' own code, on the first 30 names of DungeonMaps/test in reverse
order, explored all 30 and travelled 1,176 px (ARiADNE), 1,102 px
(Large-Scale) and 1,308 px (HDPlanner, moves chosen greedily) on average, all
at the 80 px range.
"""
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import pytest

from darklab.grid import from_png
from darklab.robots import run_race

AUTHORS_MEAN = {"ariadne": 1176, "large": 1102, "hdplanner": 1308}


def race(job):
    robot, path = job
    return run_race(robot, from_png(path))


@pytest.mark.slow
@pytest.mark.parametrize("robot", list(AUTHORS_MEAN))
def test_agrees_with_the_authors_code(robot, maps):
    paths = sorted((maps / "test").glob("*.png"), reverse=True)[:30]
    with ProcessPoolExecutor(max_workers=6, mp_context=get_context("spawn")) as pool:
        traces = list(pool.map(race, [(robot, path) for path in paths]))
    for i, (path, trace) in enumerate(zip(paths, traces)):
        print(f"{robot} {i:2d} {path.name:24s} {trace.distance:7.1f} px {trace.steps:3d} steps "
              f"{trace.end} refused={trace.refused}")
    mean = sum(trace.distance for trace in traces) / len(traces)
    print(f"{robot} mean {mean:.1f} px, authors {AUTHORS_MEAN[robot]}")
    assert [trace.end for trace in traces] == ["explored"] * 30
    assert abs(mean - AUTHORS_MEAN[robot]) <= 0.03 * AUTHORS_MEAN[robot]
