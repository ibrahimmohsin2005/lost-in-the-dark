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


def eval_pool(maps: Path, gallery: list[dict]) -> list[str]:
    """Names of the `test` mazes that may be used for evaluation.

    Left out: the gallery mazes, matched by content because they come from other
    folders, and the names already used in early tests.
    """
    names = sorted(path.name for path in (maps / "test").glob("*.png"))
    used_early = set(sorted(names, reverse=True)[:USED_IN_EARLY_TESTS])
    in_gallery = {decode(entry["code"]).cells.tobytes() for entry in gallery}
    return [
        name for name in names
        if name not in used_early and from_png(maps / "test" / name).cells.tobytes() not in in_gallery
    ]


def choose_eval_ids(maps: Path, gallery: list[dict]) -> dict:
    chosen = random.Random(EVAL_SEED).sample(eval_pool(maps, gallery), EVAL_COUNT)
    return {"seed": EVAL_SEED, "folder": "test", "mazes": sorted(chosen)}


def main() -> None:
    gallery = build_gallery(MAPS)
    lines = ",\n".join(json.dumps(entry) for entry in gallery)
    GALLERY.write_text(f"[\n{lines}\n]\n")
    EVAL_IDS.write_text(json.dumps(choose_eval_ids(MAPS, gallery), indent=1) + "\n")
    print(f"wrote {GALLERY}\nwrote {EVAL_IDS}")


if __name__ == "__main__":
    main()
