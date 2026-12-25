"""The processes that play episodes for the learner and run validation races."""
import multiprocessing
import os
import queue
import signal
import traceback
from collections.abc import Callable

import torch

from darklab.grid import from_png
from darklab.robots import Policy, run_race
from train.learner import networks
from train.shift_env import ShiftEnv, training_episode


def _episode(policy: torch.nn.Module, training, index: int, weights: dict) -> tuple:
    policy.load_state_dict({name: torch.from_numpy(value) for name, value in weights.items()})
    episode = training_episode(training, index)
    env = ShiftEnv(episode.maze, episode.edits)
    transitions = env.rollout(policy, torch.Generator().manual_seed(index))
    metrics = {"index": index, "edited": bool(episode.edits), "end": env.end, "steps": env.steps,
               "distance": env.distance, "refused": env.refused,
               "episode_reward": sum(t.reward for t in transitions)}
    return transitions, metrics


def _work(jobs, results) -> None:
    os.nice(10)  # the laptop is shared
    torch.set_num_threads(1)
    policy = networks()[0](4, 128)
    models: dict[str, Policy] = {}
    while (job := jobs.get()) is not None:
        kind, key, *args = job
        try:
            if kind == "episode":
                out = _episode(policy, *args)
            else:
                model, maze, edits = args
                if model not in models:
                    models = {model: Policy("ours", model)}
                out = run_race("ours", from_png(maze), edits, policy=models[model])
            results.put((kind, key, out))
        except Exception:
            results.put(("error", key, traceback.format_exc()))


class Workers:
    def __init__(self, count: int) -> None:
        context = multiprocessing.get_context("spawn")
        self.jobs, self.results = context.Queue(), context.Queue()
        self._processes = [context.Process(target=_work, args=(self.jobs, self.results), daemon=True)
                           for _ in range(count)]
        # Ctrl-C and Colab's Stop are for the parent alone: it saves, then ends
        # the workers. A worker hit while waiting can leave the job queue locked.
        # An ignored signal stays ignored in a spawned process.
        before = signal.signal(signal.SIGINT, signal.SIG_IGN)
        for process in self._processes:
            process.start()
        signal.signal(signal.SIGINT, before)
        self.count = count

    def put(self, kind: str, key, *args) -> None:
        self.jobs.put((kind, key, *args))

    def get(self, should_stop: Callable[[], bool] = lambda: False) -> tuple | None:
        """The next (kind, key, result), or None once asked to stop.
        Raises if a job or a process failed."""
        while not should_stop():
            try:
                kind, key, out = self.results.get(timeout=0.5)
            except queue.Empty:
                if not all(process.is_alive() for process in self._processes):
                    raise RuntimeError("a worker process died")
                continue
            if kind == "error":
                raise RuntimeError(f"job {key} failed in a worker:\n{out}")
            return kind, key, out
        return None

    def close(self) -> None:
        """End the workers at once: whatever they are doing is not wanted."""
        for process in self._processes:
            process.terminate()
        for process in self._processes:
            process.join(timeout=2)
            if process.is_alive():
                process.kill()
                process.join(timeout=2)
        for channel in (self.jobs, self.results):
            channel.cancel_join_thread()
            channel.close()
