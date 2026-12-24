"""Write the mazes that prove Python and TypeScript agree on the maze code.

Usage: python lab/scripts/write_code_fixtures.py
"""
import json
from pathlib import Path

from darklab.grid import encode, from_png

LAB = Path(__file__).resolve().parents[1]
OUT = LAB.parent / "site" / "tests" / "fixtures" / "codes.json"
MAPS = LAB / "vendor" / "ariadne" / "DungeonMaps"

entries = []
for folder in ("easy", "medium", "complex", "test"):
    for path in sorted((MAPS / folder).glob("*.png"))[:5]:
        maze = from_png(path)
        entries.append({
            "file": f"{folder}/{path.name}",
            "start": maze.start,
            "rows": ["".join("." if free else "#" for free in row) for row in maze.cells],
            "code": encode(maze),
        })
OUT.write_text(json.dumps(entries, indent=1) + "\n")
print(f"wrote {len(entries)} mazes to {OUT}")
