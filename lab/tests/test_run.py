"""Stopping and carrying on, run for real on a few mazes."""
import json
import os
import signal
import subprocess
import sys
import time

import pytest

from conftest import LAB

pytestmark = [pytest.mark.slow,
              pytest.mark.skipif(not (LAB / "vendor" / "large").exists(), reason="lab/vendor is absent")]

DRIVER = """
import sys
from pathlib import Path
from train import learner, run, validate

validate.OUT = Path(sys.argv.pop(1))
# Learn from the first episode on, so that a stop can arrive during learning.
learner.Learner.__init__.__defaults__ = (None, learner.RELEASED, 16, 4, 60, 0)

if __name__ == "__main__":
    run.main()
"""


def start(tmp_path, out, *args):
    driver = tmp_path / "driver.py"
    driver.write_text(DRIVER)
    return subprocess.Popen(
        [sys.executable, str(driver), str(tmp_path / out), "--resume", "--mirror", str(tmp_path / "drive"),
         "--device", "cpu", "--workers", "2", *args],
        cwd=LAB, env={**os.environ, "PYTHONPATH": str(LAB)}, stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT, text=True, start_new_session=True)


def interrupt_and_wait(process):
    """As Ctrl-C does: the whole process group gets the signal."""
    began = time.monotonic()
    os.killpg(process.pid, signal.SIGINT)
    out = process.communicate(timeout=60)[0]
    return time.monotonic() - began, out


def wait_for(condition, process):
    for _ in range(600):
        assert process.poll() is None, process.communicate()[0]
        if condition():
            return
        time.sleep(0.2)
    raise AssertionError("timed out")


def events(path):
    return [json.loads(line) for line in (path / "train.jsonl").read_text().splitlines()]


def test_a_stop_while_learning_saves_and_ends_at_once_and_a_new_machine_carries_on(tmp_path):
    first = start(tmp_path, "out", "--episodes", "50", "--validate-every", "0")
    log = tmp_path / "out" / "train.jsonl"
    wait_for(lambda: log.exists() and '"updates": 60,' in log.read_text(), first)
    time.sleep(1)  # now in the second round of 60 updates
    seconds, out = interrupt_and_wait(first)
    assert first.returncode == 0 and "saved at run" in out, out
    assert seconds < 10, out
    done = events(tmp_path / "out")[-1]["episode"]
    assert (tmp_path / "drive" / "checkpoint.pth").exists()

    # A new Colab session: nothing local, only the copy on Drive.
    second = start(tmp_path, "new", "--episodes", str(done), "--validate-every", "0")
    out = second.communicate(timeout=120)[0]
    assert second.returncode == 0 and f"resuming at run {done}" in out, out


def test_a_stop_during_a_validation_ends_at_once(tmp_path):
    process = start(tmp_path, "out", "--episodes", "40", "--validate-every", "10")
    wait_for((tmp_path / "out" / "policy-original.onnx").exists, process)
    time.sleep(1)
    seconds, out = interrupt_and_wait(process)
    assert process.returncode == 0 and seconds < 10, out
    assert not (tmp_path / "out" / "original.json").exists()
