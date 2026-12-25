"""The one definition of stuck, shared by training validation and the evaluation.

stuck: the robot bounced, at any time in the race, with its last 20 moves or
    refused moves on 2 spots or fewer (Trace.stuck_at, see darklab.robots).
limit: the race used all its steps without exploring the maze.
stuck_at_limit: both at once, still bouncing when the steps ran out.
"""
from collections.abc import Sequence

from darklab.robots import Trace


def stuck_and_limit(trace: Trace) -> tuple[bool, bool]:
    return trace.stuck_at is not None, trace.end in ("limit", "stuck")


def summarise(traces: Sequence[Trace]) -> dict:
    """Counts over all the races."""
    flags = [stuck_and_limit(t) for t in traces]
    return {
        "n": len(traces),
        "explored": sum(t.end == "explored" for t in traces),
        "stuck": sum(stuck for stuck, _ in flags),
        "limit": sum(limit for _, limit in flags),
        "stuck_at_limit": sum(t.end == "stuck" for t in traces),
    }


def paired(before: Sequence[Trace], after: Sequence[Trace]) -> dict:
    """The same races run by two versions, in the same order.

    *_fixed counts races with the trouble before and not after, *_new the reverse.
    Distances are means over the races both versions explored.
    """
    pairs = list(zip(before, after, strict=True))
    both = [(a.distance, b.distance) for a, b in pairs if a.end == b.end == "explored"]
    out = {"both_explored": len(both),
           "distance_before": sum(a for a, _ in both) / len(both) if both else None,
           "distance_after": sum(b for _, b in both) / len(both) if both else None}
    for i, name in enumerate(("stuck", "limit")):
        flags = [(stuck_and_limit(a)[i], stuck_and_limit(b)[i]) for a, b in pairs]
        out[f"{name}_fixed"] = sum(a and not b for a, b in flags)
        out[f"{name}_new"] = sum(b and not a for a, b in flags)
    return out
