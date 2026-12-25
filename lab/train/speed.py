"""How fast is this computer? Measures a few minutes and projects the full run.

Usage: python -m train.speed [--workers N] [--device cuda|mps|cpu]
Nothing is saved and the released weights are not changed on disk.
"""
import argparse
import tempfile
import time
from pathlib import Path

import torch

from train import validate as validation
from train.learner import MINIMUM_BUFFER_SIZE, Learner
from train.shift_env import HELD_BACK, split_mazes
from train.workers import Workers


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--workers", type=int, default=validation.default_workers())
    p.add_argument("--device")
    p.add_argument("--minimum", type=int, default=MINIMUM_BUFFER_SIZE, help="smaller only for tests")
    p.add_argument("--rounds", type=int, default=5)
    args = p.parse_args()

    learner = Learner(args.device, minimum_buffer=args.minimum, warmup=0)
    training = split_mazes()[0]
    workers = Workers(args.workers)
    try:
        print(f"learning on {learner.device}, {args.workers} workers. Playing practice runs...", flush=True)
        weights = {name: value.cpu().numpy() for name, value in learner.policy.state_dict().items()}
        sent = 0

        def play(count: int) -> None:
            nonlocal sent
            for _ in range(count):
                workers.put("episode", sent, training, sent, weights)
                sent += 1
            for _ in range(count):
                learner.add(workers.get()[2][0])

        play(args.workers)  # starting the workers is not part of the speed
        began, runs = time.monotonic(), 0
        while len(learner.buffer) < max(args.minimum, learner.batch):
            play(4 * args.workers)
            runs += 4 * args.workers
        if not runs:
            began, runs = time.monotonic(), 4 * args.workers
            play(runs)
        walk = (time.monotonic() - began) / runs

        print("Learning...", flush=True)
        learner.train_round()  # the first round also sets the GPU up
        began = time.monotonic()
        for _ in range(args.rounds):
            learner.train_round()
        learn = (time.monotonic() - began) / args.rounds

        print("Racing a few held-back mazes...", flush=True)
        with tempfile.TemporaryDirectory() as folder:
            model = validation.export_policy(learner.policy.state_dict(), Path(folder) / "policy.onnx")
            mazes = 4 * args.workers
            began = time.monotonic()
            validation.race_all(model, workers, limit=mazes)
            one_validation = (time.monotonic() - began) / mazes * HELD_BACK
    finally:
        workers.close()

    per_run = max(learn, walk)  # they happen at the same time
    print(f"\nPer practice run: {per_run:.2f} s (learning {learn:.2f} s, maze walking {walk:.2f} s; "
          f"the two overlap).\nOne check on the held-back mazes: {one_validation / 60:.1f} min.\n")
    print(f"{'practice runs':>14}{'checks':>8}{'projected time':>18}")
    for target in (2000, 5000, 10000):
        checks = -(-target // validation.interval(target)) + 1  # and the original, once
        seconds = target * per_run + checks * one_validation
        print(f"{target:>14}{checks:>8}{seconds / 3600:>12.1f} hours")
    if learner.device == "cpu":
        print("\nNo GPU is in use: these times are far longer than with one.")


if __name__ == "__main__":
    torch.set_num_threads(2)
    main()
