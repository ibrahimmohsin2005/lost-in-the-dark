"""Train `ours`: fine-tune the released Large-Scale model on changing mazes.

Usage: python -m train.run (--minutes M | --episodes N) [--resume]
           [--validate-every 2000] [--workers 5] [--device mps|cpu|cuda]

As in the authors' driver.py, one job per worker is in flight, and each finished
episode is followed by 8 updates. Ctrl-C or SIGTERM stops and saves.
"""
import argparse
import json
import signal
import time

import torch

import darklab
from train import validate as validation
from train.learner import RELEASED, WARMUP_UPDATES, Learner
from train.shift_env import LAB, split_mazes
from train.workers import Workers

OUT = validation.OUT
CHECKPOINT = OUT / "checkpoint.pth"
SAVE_SECONDS = 20 * 60


def main() -> None:
    parser = argparse.ArgumentParser()
    length = parser.add_mutually_exclusive_group(required=True)
    length.add_argument("--minutes", type=float)
    length.add_argument("--episodes", type=int, help="total, counting those before a resume")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--validate-every", type=int, default=2000)
    parser.add_argument("--workers", type=int, default=5)
    parser.add_argument("--device")
    args = parser.parse_args()
    # An installed darklab from another checkout must not stand in for this one.
    assert darklab.__file__.startswith(str(LAB)), darklab.__file__
    OUT.mkdir(parents=True, exist_ok=True)
    if CHECKPOINT.exists() and not args.resume:
        parser.error(f"{CHECKPOINT} exists: pass --resume, or move it away")

    torch.set_num_threads(4)
    learner = Learner(args.device, CHECKPOINT if args.resume else RELEASED)
    # The buffer starts empty after a resume; the warm-up was counted before.
    training = split_mazes()[0]
    workers = Workers(args.workers)
    stop = []
    signal.signal(signal.SIGTERM, lambda *_: stop.append(True))
    log = (OUT / "train.jsonl").open("a")

    def note(**entry) -> None:
        log.write(json.dumps({"time": round(time.time()), **entry}) + "\n")
        log.flush()

    note(event="start", device=learner.device, workers=args.workers, training_mazes=len(training),
         episode=learner.episode, warmup=WARMUP_UPDATES)
    baseline, best = None, None
    if args.validate_every:
        baseline = validation.original(workers)
        best_file = OUT / "best.json"
        if best_file.exists():
            best = tuple(json.loads(best_file.read_text())["score"])

    def state_dict() -> dict:
        return {name: value.cpu().numpy() for name, value in learner.policy.state_dict().items()}

    start = last_save = time.time()
    next_index, done, in_flight = learner.episode, learner.episode, 0
    due = done + args.validate_every if args.validate_every else None

    def time_is_up() -> bool:
        if args.minutes is not None:
            return time.time() - start >= 60 * args.minutes
        return next_index >= args.episodes

    try:
        weights = state_dict()
        while True:
            validating = due is not None and next_index >= due
            while in_flight < args.workers and not (stop or time_is_up() or validating):
                workers.put("episode", next_index, training, next_index, weights)
                next_index += 1
                in_flight += 1
                validating = due is not None and next_index >= due
            if in_flight == 0:
                if validating and not stop:
                    best = check(learner, workers, baseline, best, done, note)
                    due += args.validate_every
                    continue
                break
            _, _, (transitions, metrics) = workers.get()
            in_flight -= 1
            done += 1
            learner.add(transitions)
            began = time.time()
            stats = learner.train_round()
            if stats:
                weights = state_dict()
            note(episode=done, seconds=round(time.time() - start, 1), update_seconds=round(time.time() - began, 2),
                 updates=learner.updates_done, **metrics, **(stats or {}))
            if time.time() - last_save >= SAVE_SECONDS:
                learner.episode = next_index
                learner.save(CHECKPOINT)
                last_save = time.time()
    except KeyboardInterrupt:
        pass
    finally:
        learner.episode = next_index
        learner.save(CHECKPOINT)
        note(event="stop", episode=done, seconds=round(time.time() - start, 1), updates=learner.updates_done)
        workers.close()


def check(learner: Learner, workers: Workers, baseline: dict, best: tuple | None, done: int, note) -> tuple | None:
    """Validate, and keep this version if it is the best so far."""
    report = validation.validate(f"ep{done}", learner.policy.state_dict(), workers, baseline)
    found = validation.score(report)
    note(event="validation", episode=done, score=found,
         unchanged=report["unchanged"], changed=report["changed"])
    if found is None or (best is not None and found >= best):
        return best
    learner.save(OUT / "best.pth")
    (OUT / "best.json").write_text(json.dumps({"episode": done, "score": found}) + "\n")
    return found


if __name__ == "__main__":
    main()
