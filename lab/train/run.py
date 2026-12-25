"""Train `ours`: fine-tune the released Large-Scale model on changing mazes.

Usage: python -m train.run (--minutes M | --episodes N) [--resume]
           [--mirror FOLDER] [--validate-every 2000] [--save-minutes 8]
           [--workers N] [--device mps|cpu|cuda]

As in the authors' driver.py, a new episode starts as soon as one finishes, and
each finished one is followed by 8 updates. Ctrl-C or SIGTERM saves and ends
within seconds; the episodes then being played are played again next time.

--mirror keeps a copy of everything needed to carry on in another folder (Google
Drive on Colab), and starts from that copy when it is the newer one.
"""
import argparse
import contextlib
import json
import os
import shutil
import signal
import time
from collections import deque
from pathlib import Path

import torch

import darklab
from train import validate as validation
from train.learner import RELEASED, WARMUP_UPDATES, Learner
from train.shift_env import LAB, split_mazes
from train.workers import Workers

# What a later session needs, in an order that keeps best.json the last word on best.
KEPT = ("checkpoint.pth", "best.pth", "policy-best.onnx", "best.json", "original.json",
        "validations.jsonl", "validation-*.json", "policy-ep*.onnx", "train.jsonl")
PRINT_SECONDS = 30


def copy_newer(source: Path, target: Path) -> None:
    """Copy the files worth keeping that `target` lacks or has older ones of."""
    target.mkdir(parents=True, exist_ok=True)
    for pattern in KEPT:
        for path in sorted(source.glob(pattern)):
            there = target / path.name
            new = path.stat()
            if there.exists() and there.stat().st_size == new.st_size and there.stat().st_mtime >= new.st_mtime - 0.01:
                continue
            partial = target / f"{path.name}.partial"
            shutil.copyfile(path, partial)
            with contextlib.suppress(OSError):  # Drive may not take the file's times
                shutil.copystat(path, partial)
            os.replace(partial, there)


def duration(seconds: float) -> str:
    hours, minutes = divmod(round(seconds / 60), 60)
    return f"{hours} h {minutes:02d} min"


class Run:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.out: Path = validation.OUT
        self.checkpoint = self.out / "checkpoint.pth"
        self.stopping = False

    def stopped(self) -> bool:
        return self.stopping

    def note(self, **entry) -> None:
        with (self.out / "train.jsonl").open("a") as log:
            log.write(json.dumps({"time": round(time.time()), **entry}) + "\n")

    def save(self) -> None:
        self.learner.episode = self.done
        self.learner.save(self.checkpoint)
        self.mirror()

    def mirror(self) -> None:
        if not self.args.mirror:
            return
        try:
            copy_newer(self.out, Path(self.args.mirror))
        except OSError as error:  # Drive full or briefly gone: training goes on
            print(f"WARNING: could not copy to {self.args.mirror}: {error}", flush=True)

    def main(self) -> None:
        args = self.args
        signal.signal(signal.SIGINT, self._stop)
        signal.signal(signal.SIGTERM, self._stop)
        self.out.mkdir(parents=True, exist_ok=True)
        if args.mirror and Path(args.mirror).exists():
            copy_newer(Path(args.mirror), self.out)
        resume = self.checkpoint.exists()
        if resume and not args.resume:
            raise SystemExit(f"{self.checkpoint} exists: pass --resume, or move it away")

        torch.set_num_threads(min(4, os.cpu_count() or 1))
        self.learner = Learner(args.device, self.checkpoint if resume else RELEASED)
        self.done = self.learner.episode
        training = split_mazes()[0]
        self.workers = Workers(args.workers)
        print(f"{'resuming at run ' + str(self.done) if resume else 'starting from the released weights'}; "
              f"learning on {self.learner.device}, {args.workers} workers", flush=True)
        self.note(event="start", device=self.learner.device, workers=args.workers,
                  training_mazes=len(training), episode=self.done, warmup=WARMUP_UPDATES)
        try:
            self._loop(training)
        except validation.Stopped:
            pass
        finally:
            self.note(event="stop", episode=self.done, updates=self.learner.updates_done)
            self.save()
            self.workers.close()
            print(f"saved at run {self.done}", flush=True)

    def _stop(self, *_) -> None:
        if not self.stopping:
            print("stopping: saving now", flush=True)
        self.stopping = True

    def _validated(self) -> int:
        """The run count at the latest finished validation."""
        record = self.out / "validations.jsonl"
        if not record.exists():
            return 0
        return max((json.loads(line)["episode"] for line in record.read_text().splitlines()), default=0)

    def _loop(self, training) -> None:
        args, learner, workers = self.args, self.learner, self.workers
        every = args.validate_every
        baseline = None
        if every:
            if not (self.out / "original.json").exists():
                print("racing the released weights once, to compare against", flush=True)
            baseline = validation.original(workers, self.stopped, args.held_back)
            self.mirror()
        due = self._validated() + every if every else None

        start = last_save = last_print = time.monotonic()
        recent: deque[float] = deque([start], maxlen=50)
        next_index, in_flight = self.done, 0

        def time_is_up() -> bool:
            if args.minutes is not None:
                return time.monotonic() - start >= 60 * args.minutes
            return next_index >= args.episodes

        def validating() -> bool:
            return due is not None and next_index >= due

        def weights() -> dict:
            return {name: value.cpu().numpy() for name, value in learner.policy.state_dict().items()}

        latest = weights()

        def dispatch() -> None:
            nonlocal next_index, in_flight
            # One more than there are workers, so that none waits for the learner.
            while in_flight <= args.workers and not (self.stopping or time_is_up() or validating()):
                workers.put("episode", next_index, training, next_index, latest)
                next_index += 1
                in_flight += 1

        while not self.stopping:
            dispatch()
            if in_flight == 0:
                finished = time_is_up()
                if due is not None and (validating() or (finished and self._validated() < self.done)):
                    self._check(baseline)
                    due = self.done + every
                    last_save = time.monotonic()
                    continue
                break
            got = workers.get(self.stopped)
            if got is None:
                break
            transitions, metrics = got[2]
            in_flight -= 1
            self.done += 1
            learner.add(transitions)
            dispatch()
            began = time.monotonic()
            stats = learner.train_round(self.stopped)
            if stats:
                latest = weights()
            now = time.monotonic()
            self.note(episode=self.done, update_seconds=round(now - began, 2), updates=learner.updates_done,
                      **metrics, **(stats or {}))
            recent.append(now)
            if now - last_save >= 60 * args.save_minutes:
                self.save()
                last_save = now
            if now - last_print >= PRINT_SECONDS:
                last_print = now
                per_run = (recent[-1] - recent[0]) / (len(recent) - 1)
                left = ((args.episodes - self.done) * per_run if args.episodes is not None
                        else 60 * args.minutes - (now - start))
                print(f"run {self.done}/{args.episodes or '-'} | {per_run:.1f} s per run | "
                      f"about {duration(left)} left | {learner.updates_done} updates", flush=True)

    def _check(self, baseline: dict) -> None:
        """Validate, and keep this version if it is the best so far."""
        self.save()
        print(f"run {self.done}: racing the held-back mazes", flush=True)
        began = time.monotonic()
        report = validation.validate(f"ep{self.done}", self.learner.policy.state_dict(), self.workers, baseline,
                                     self.stopped, self.args.held_back)
        found = validation.score(report)
        best_file = self.out / "best.json"
        best = tuple(json.loads(best_file.read_text())["score"]) if best_file.exists() else None
        better = found is not None and (best is None or found < best)
        if better:
            self.learner.save(self.out / "best.pth")
            shutil.copyfile(self.out / report["model"], self.out / "policy-best.onnx")
            best_file.write_text(json.dumps({"episode": self.done, "score": found, "report": report}) + "\n")
        with (self.out / "validations.jsonl").open("a") as record:
            record.write(json.dumps({"episode": self.done, "score": found, "best": better, **report}) + "\n")
        self.mirror()
        changed, unchanged = report["changed"], report["unchanged"]
        print(f"run {self.done}: changed mazes {changed['explored']}/{changed['n']} explored, "
              f"{changed['stuck']} stuck; unchanged {unchanged['explored']}/{unchanged['n']} explored. "
              f"{'New best.' if better else 'Not better than the best so far.'} "
              f"({duration(time.monotonic() - began)})", flush=True)


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    length = p.add_mutually_exclusive_group(required=True)
    length.add_argument("--minutes", type=float)
    length.add_argument("--episodes", type=int, help="total, counting those before a resume")
    p.add_argument("--resume", action="store_true", help="carry on from a checkpoint, if there is one")
    p.add_argument("--mirror", help="folder to keep a copy of the results in")
    p.add_argument("--validate-every", type=int, default=2000)
    p.add_argument("--save-minutes", type=float, default=8)
    p.add_argument("--held-back", type=int, help="validate on this many mazes only (for tests)")
    p.add_argument("--workers", type=int, default=validation.default_workers())
    p.add_argument("--device")
    return p


def main() -> None:
    # An installed darklab from another checkout must not stand in for this one.
    assert Path(darklab.__file__).resolve().is_relative_to(LAB), darklab.__file__
    Run(parser().parse_args()).main()


if __name__ == "__main__":
    main()
