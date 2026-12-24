"""Pick the 120 gallery mazes and the 300 evaluation mazes.

Usage: python -m darklab.gallery
"""
import json
import random
from pathlib import Path

from darklab.grid import decode, encode, from_png

LAB = Path(__file__).resolve().parents[1]
MAPS = LAB / "vendor" / "ariadne" / "DungeonMaps"
GALLERY = LAB.parent / "site" / "public" / "data" / "gallery.json"
EVAL_IDS = LAB / "eval" / "eval_ids.json"

LEVELS = (("easy", "Easy"), ("medium", "Medium"), ("complex", "Hard"))
PER_LEVEL = 40
EVAL_COUNT = 300
EVAL_SEED = 2026
USED_IN_EARLY_TESTS = 30


def _key(path: Path) -> bytes:
    """A maze's content, ignoring its file name and start."""
    return from_png(path).cells.tobytes()


def build_gallery(maps: Path) -> list[dict]:
    gallery, seen = [], set()
    for folder, level in LEVELS:
        unique = []
        for path in sorted((maps / folder).glob("*.png")):
            maze = from_png(path)
            key = maze.cells.tobytes()
            if key not in seen:
                seen.add(key)
                unique.append(maze)
        unique.sort(key=lambda maze: int(maze.cells.sum()))  # stable: ties stay in name order
        for i in range(PER_LEVEL):
            maze = unique[round(i * (len(unique) - 1) / (PER_LEVEL - 1))]
            gallery.append({"id": len(gallery) + 1, "level": level, "code": encode(maze)})
    return gallery


def choose_eval_ids(maps: Path, gallery: list[dict]) -> dict:
    """300 `test` mazes that are not in the gallery, in `complex`, or used early.

    Matching is by content, because `test` contains the `complex` mazes.
    """
    names = sorted(path.name for path in (maps / "test").glob("*.png"))
    used_early = set(sorted(names, reverse=True)[:USED_IN_EARLY_TESTS])
    excluded = {decode(entry["code"]).cells.tobytes() for entry in gallery}
    excluded |= {_key(path) for path in (maps / "complex").glob("*.png")}
    excluded |= {_key(maps / "test" / name) for name in used_early}

    candidates = []
    for name in names:
        key = _key(maps / "test" / name)
        if key not in excluded:
            excluded.add(key)
            candidates.append(name)
    chosen = random.Random(EVAL_SEED).sample(candidates, EVAL_COUNT)
    return {"seed": EVAL_SEED, "folder": "test", "mazes": sorted(chosen)}


def main() -> None:
    gallery = build_gallery(MAPS)
    lines = ",\n".join(json.dumps(entry) for entry in gallery)
    GALLERY.write_text(f"[\n{lines}\n]\n")
    EVAL_IDS.write_text(json.dumps(choose_eval_ids(MAPS, gallery), indent=1) + "\n")
    print(f"wrote {GALLERY}\nwrote {EVAL_IDS}")


if __name__ == "__main__":
    main()
