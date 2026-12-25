"""Show how `ours` compares with the original, and pack what to bring back.

Usage: python -m train.result [--zip FILE]
Reads train/out/. The table is from the 200 held-back mazes, not the final
evaluation mazes.
"""
import argparse
import json
import zipfile
from pathlib import Path

from darklab.metrics import summarise
from darklab.robots import Trace
from train import validate as validation

PACKED = ("best.pth", "policy-best.onnx", "best.json", "checkpoint.pth", "original.json",
          "validations.jsonl", "validation-*.json", "policy-ep*.onnx", "train.jsonl")
ROWS = (("explored", "mazes fully explored"), ("stuck", "got stuck (bounced for 20 moves)"),
        ("limit", "ran out of moves"))


def table(out: Path) -> str:
    record = out / "validations.jsonl"
    if not record.exists():
        return "No check has finished yet, so there is nothing to compare."
    saved = json.loads((out / "original.json").read_text())
    original = {c: [Trace(**t) for t in saved[c]] for c in validation.CONDITIONS}
    columns = [("latest", json.loads(record.read_text().splitlines()[-1]))]
    best_file = out / "best.json"
    if best_file.exists():
        best = json.loads(best_file.read_text())
        columns.insert(0, ("best", {**best["report"], "episode": best["episode"]}))

    def row(label: str, first, cells) -> str:
        return f"  {label:34}{first:>12}" + "".join(f"{cell:>22}" for cell in cells)

    lines = [row("", "original", [f"{name} (run {report['episode']})" for name, report in columns])]
    for condition in validation.CONDITIONS:
        before = summarise(original[condition])
        lines.append(f"\n{condition.upper()} mazes ({before['n']})")
        lines += [row(label, before[key], [report[condition][key] for _, report in columns]) for key, label in ROWS]
        changes = []
        for _, report in columns:
            d = report[condition]["against_large"]
            after = d["distance_after"]
            changes.append("-" if after is None else f"{after / d['distance_before'] - 1:+.1%}")
        lines.append(row("route length against the original", "", changes))
    if not best_file.exists():
        lines.append("\nNo version yet kept unchanged routes within 5% of the original, so there is no best.")
    return "\n".join(lines)


def pack(out: Path, target: Path) -> None:
    partial = out / "result.partial"
    with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as archive:
        for pattern in PACKED:
            for path in sorted(out.glob(pattern)):
                archive.write(path, path.name)
    target.write_bytes(partial.read_bytes())
    partial.unlink()


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--zip", type=Path, default=validation.OUT / "ours-result.zip")
    args = p.parse_args()
    print(table(validation.OUT))
    pack(validation.OUT, args.zip)
    print(f"\nSaved {args.zip}")


if __name__ == "__main__":
    main()
