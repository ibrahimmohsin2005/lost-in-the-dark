"""Build the one file to upload for training on Colab: train/out/ours-training-2.zip.

Usage (from lab/, with lab/vendor fetched): python -m train.make_zip
It holds the code, the authors' model and released weights with their licence,
and the maze pictures, with the training/held-back split already worked out (so
no gallery or evaluation maze is needed, or included).
"""
import json
import zipfile
from pathlib import Path

from train.learner import RELEASED
from train.shift_env import LAB, TRAIN_MAPS, split_mazes
from train.validate import OUT

DARKLAB = ("__init__.py", "export.py", "grid.py", "world.py", "graph_uniform.py", "graph_beacon.py",
           "robots.py", "metrics.py", "LICENSE-MARMot.txt", "LICENSE-HDPlanner.txt")
TRAIN = ("__init__.py", "attention.py", "shift_env.py", "learner.py", "workers.py", "validate.py", "run.py",
         "speed.py", "result.py", "README.md")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    training, held_back = split_mazes()
    large = LAB / "vendor" / "large"
    files = [*(LAB / "darklab" / name for name in DARKLAB), *(LAB / "train" / name for name in TRAIN),
             large / "model.py", large / "LICENSE", RELEASED, *training, *held_back]
    assert all(path.parent == TRAIN_MAPS for path in (*training, *held_back))
    split = {"training": [p.name for p in training], "held_back": [p.name for p in held_back]}
    target = OUT / "ours-training-2.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            # Fixed dates and names relative to lab/: nothing about this computer.
            entry = zipfile.ZipInfo(f"ours-training/lab/{path.relative_to(LAB).as_posix()}", (2026, 1, 1, 0, 0, 0))
            archive.writestr(entry, path.read_bytes(), zipfile.ZIP_DEFLATED)
        archive.writestr(zipfile.ZipInfo("ours-training/lab/train/split.json", (2026, 1, 1, 0, 0, 0)),
                         json.dumps(split), zipfile.ZIP_DEFLATED)
    print(f"wrote {target}: {len(training)} training and {len(held_back)} held-back mazes, "
          f"{target.stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
