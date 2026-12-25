import hashlib
import json
import random

import numpy as np
import pytest
import torch

from conftest import LAB, REPO
from darklab.grid import decode, from_png
from darklab.robots import Policy, run_race
from darklab.world import FREE_PX
from test_world import open_maze
from train import shift_env
from train.learner import Learner
from train.shift_env import ShiftEnv, critic_graph, split_mazes, training_episode

pytestmark = pytest.mark.skipif(not (LAB / "vendor" / "large").exists(), reason="lab/vendor is absent")


def digest(maze):
    return hashlib.sha256(np.packbits(maze.cells).tobytes()).hexdigest()


@pytest.fixture(scope="module")
def split():
    return split_mazes()


def test_about_half_of_episodes_have_edits_and_they_are_in_range():
    plans = [shift_env.training_edits(i) for i in range(200)]
    edited = [p for p in plans if p]
    assert 80 <= len(edited) <= 120
    assert all(3 <= len(p) <= 6 and all(3 <= e["step"] <= 40 for e in p) for p in edited)
    assert {e["kind"] for p in edited for e in p} == {"drop", "smash"}
    assert plans == [shift_env.training_edits(i) for i in range(200)]


def test_an_edit_never_lands_on_the_robot():
    rng = random.Random(1)
    for _ in range(5):
        edits = [{"step": s, "kind": "drop", "c": c, "r": r}
                 for s in range(1, 30) for c, r in [(rng.randint(1, 6), rng.randint(1, 6)) for _ in range(6)]]
        env = ShiftEnv(open_maze(), edits)
        while not env.over:
            x, y = env.pos
            assert env.world.pixels[y, x] == FREE_PX
            env.step(rng.randrange(1, 1 + len(env.graph.neighbours)))


def test_the_critic_graph_has_no_edge_through_a_new_block():
    edits = [{"step": 1, "kind": "drop", "c": 10, "r": 4}]
    env = ShiftEnv(open_maze(), edits)
    block = (10 * 16, 4 * 16, 12 * 16, 6 * 16)

    def crosses(graph):
        nodes, found = graph.nodes, 0
        for i, j in zip(*np.nonzero(graph.adj)):
            for t in np.linspace(0, 1, 40):
                x, y = nodes[i] + t * (nodes[j] - nodes[i])
                if block[0] + 1 < x < block[2] - 1 and block[1] + 1 < y < block[3] - 1:
                    found += 1
                    break
        return found

    assert crosses(env.critic) > 0
    env.step(1)
    assert crosses(env.critic) == 0
    assert np.array_equal(env.critic.adj, critic_graph(env.world).adj)


def test_the_env_replays_the_reference_engine_move_for_move(split):
    held_back = split[1]
    policy = Policy("large")
    for i, path in enumerate(held_back[:6]):
        maze = from_png(path)
        edits = shift_env.edit_plan(random.Random(i))
        env = ShiftEnv(maze, edits)
        while not env.over:
            env.step(1 + env.graph.neighbours.index(policy.choose(env.graph)))
        trace = run_race("large", maze, edits)
        assert (env.path, env.distance, env.end) == (trace.path, trace.distance, trace.end)


def test_held_back_gallery_and_evaluation_mazes_never_appear_in_training(split, maps):
    training, held_back = split
    assert len(held_back) == 200
    trained = {digest(from_png(p)) for p in training}
    assert len(trained) == len(training)
    gallery = json.loads((REPO / "site/public/data/gallery.json").read_text())
    names = json.loads((LAB / "eval/eval_ids.json").read_text())["mazes"]
    others = {
        "held back": {digest(from_png(p)) for p in held_back},
        "gallery": {digest(decode(e["code"])) for e in gallery},
        "evaluation": {digest(from_png(maps / "test" / n)) for n in names},
    }
    for name, hashes in others.items():
        assert not trained & hashes, name
    assert not others["held back"] & (others["gallery"] | others["evaluation"])


def test_save_then_resume_continues_from_the_same_episode(tmp_path, split):
    training = split[0]
    learner = Learner(device="cpu", minimum_buffer=8, batch=4, updates=2, warmup=0)
    episode = training_episode(training, 0)
    env = ShiftEnv(episode.maze, episode.edits, limit=10)
    learner.add(env.rollout(learner.policy, torch.Generator().manual_seed(0)))
    assert learner.train_round() is not None
    learner.episode = 7
    learner.save(tmp_path / "c.pth")

    resumed = Learner(device="cpu", checkpoint=tmp_path / "c.pth")
    assert (resumed.episode, resumed.updates_done, resumed.target_counter) == (7, 2, learner.target_counter)
    for name in ("policy", "q1", "q2", "target1", "target2"):
        a, b = getattr(learner, name).state_dict(), getattr(resumed, name).state_dict()
        assert all(torch.equal(a[k], b[k]) for k in a), name
    assert torch.equal(resumed.log_alpha, learner.log_alpha)
    state = resumed.policy_optimizer.state_dict()["state"]
    assert int(state[0]["step"]) == int(learner.policy_optimizer.state_dict()["state"][0]["step"])
    again = training_episode(training, resumed.episode)
    assert again == training_episode(training, 7)


def test_the_first_load_takes_critics_and_optimisers_from_the_released_checkpoint():
    learner = Learner(device="cpu")
    assert learner.episode == 0 and learner.log_alpha.item() == pytest.approx(-5.1048, abs=1e-4)
    for optimizer in (learner.policy_optimizer, learner.q1_optimizer, learner.q2_optimizer):
        assert int(optimizer.state_dict()["state"][0]["step"]) == 1241616
        assert optimizer.param_groups[0]["lr"] == 1e-5


def test_warmup_moves_the_critics_and_not_the_policy(split):
    learner = Learner(device="cpu", minimum_buffer=8, batch=4, updates=1, warmup=1)
    env = ShiftEnv(from_png(split[0][0]), [], limit=10)
    learner.add(env.rollout(learner.policy, torch.Generator().manual_seed(0)))
    policy = learner.policy.initial_embedding.weight.clone()
    critic = learner.q1.initial_embedding.weight.clone()
    learner.train_round()
    assert torch.equal(policy, learner.policy.initial_embedding.weight)
    assert not torch.equal(critic, learner.q1.initial_embedding.weight)
    learner.train_round()
    assert not torch.equal(policy, learner.policy.initial_embedding.weight)
