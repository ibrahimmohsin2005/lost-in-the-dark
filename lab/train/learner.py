"""Soft actor-critic exactly as the authors' driver.py (large-scale-DRL-exploration
8aabb0d, (c) 2024 MARMot Lab, MIT), with the released weights and optimisers to
start from. Additions: a critic-only warm-up, and saving that can resume."""
import os
import random
from collections import deque
from pathlib import Path

import numpy as np
import torch

from darklab.export import CHECKPOINTS, VENDOR, _module
from train.shift_env import Transition, View

# parameter.py
REPLAY_SIZE, MINIMUM_BUFFER_SIZE, BATCH_SIZE = 2500, 1000, 64
K_SIZE, GAMMA = 20, 1
UPDATES_PER_EPISODE = 8  # driver.py: for j in range(8)
TARGET_EVERY = 64
ENTROPY_TARGET = 0.05 * (-np.log(1 / K_SIZE))
# Ours: critic updates before the policy and alpha start to move.
WARMUP_UPDATES = 256
RELEASED = VENDOR / "large" / CHECKPOINTS["large"]
NETWORKS = ("policy", "q1", "q2", "target1", "target2")
OPTIMIZERS = ("policy_optimizer", "q1_optimizer", "q2_optimizer", "log_alpha_optimizer")


def pick_device() -> str:
    if torch.cuda.is_available():
        return "cuda"
    return "mps" if torch.backends.mps.is_available() else "cpu"


def networks() -> tuple:
    """The authors' PolicyNet and QNet classes."""
    module = _module("large_train_model", VENDOR / "large" / "model.py")
    return module.PolicyNet, module.QNet


def collate(views: list[View], device: str) -> tuple:
    """The network's arguments for a batch, padded to its largest graph.

    Padded nodes are masked out, so the padding length changes nothing (the
    authors always pad to 360).
    """
    # A few fixed lengths, so that MPS does not compile a new graph per batch.
    size, n = len(views), -32 * (-max(len(v.nodes) for v in views) // 32)
    nodes = np.zeros((size, n, 4), dtype=np.float32)
    node_mask = np.ones((size, 1, n), dtype=np.int64)
    edge_mask = np.ones((size, n, n), dtype=np.float32)
    for i, view in enumerate(views):
        k = len(view.nodes)
        nodes[i, :k] = view.nodes
        node_mask[i, 0, :k] = 0
        edge_mask[i, :k, :k] = ~view.adj
    current = np.array([v.current for v in views], dtype=np.int64)[:, None, None]
    edges = np.stack([v.edges for v in views])[:, None, :]
    padding = np.stack([v.padding for v in views]).astype(np.int64)[:, None, :]
    return tuple(torch.from_numpy(a).to(device) for a in (nodes, edges, current, node_mask, padding, edge_mask))


class Learner:
    def __init__(self, device: str | None = None, checkpoint: str | Path = RELEASED,
                 minimum_buffer: int = MINIMUM_BUFFER_SIZE, batch: int = BATCH_SIZE,
                 updates: int = UPDATES_PER_EPISODE, warmup: int = WARMUP_UPDATES) -> None:
        self.device = device or pick_device()
        self.minimum_buffer, self.batch, self.updates, self.warmup = minimum_buffer, batch, updates, warmup
        saved = torch.load(checkpoint, map_location="cpu", weights_only=True)
        resumed = "target1_model" in saved
        PolicyNet, QNet = networks()
        self.policy = PolicyNet(4, 128)
        self.q1, self.q2, self.target1, self.target2 = (QNet(4, 128) for _ in range(4))
        self.policy.load_state_dict(saved["policy_model"])
        self.q1.load_state_dict(saved["q_net1_model"])
        self.q2.load_state_dict(saved["q_net2_model"])
        self.target1.load_state_dict(saved["target1_model" if resumed else "q_net1_model"])
        self.target2.load_state_dict(saved["target2_model" if resumed else "q_net2_model"])
        for name in NETWORKS:
            getattr(self, name).to(self.device)
        self.target1.eval()
        self.target2.eval()
        self.log_alpha = saved["log_alpha"].detach().clone().to(self.device).requires_grad_()
        self.policy_optimizer = torch.optim.Adam(self.policy.parameters(), lr=1e-5)
        self.q1_optimizer = torch.optim.Adam(self.q1.parameters(), lr=1e-5)
        self.q2_optimizer = torch.optim.Adam(self.q2.parameters(), lr=1e-5)
        self.log_alpha_optimizer = torch.optim.Adam([self.log_alpha], lr=1e-4)
        self.policy_optimizer.load_state_dict(saved["policy_optimizer"])
        self.q1_optimizer.load_state_dict(saved["q_net1_optimizer"])
        self.q2_optimizer.load_state_dict(saved["q_net2_optimizer"])
        self.log_alpha_optimizer.load_state_dict(saved["log_alpha_optimizer"])
        # The released file's own episode count is the authors'; ours start at 0.
        self.episode = saved["episode"] if resumed else 0
        self.updates_done = saved["updates_done"] if resumed else 0
        self.target_counter = saved["target_counter"] if resumed else 1
        self.buffer: deque[Transition] = deque(maxlen=REPLAY_SIZE)
        self._sampler = random.Random(f"replay-{self.episode}")

    def add(self, transitions: list[Transition]) -> None:
        self.buffer.extend(transitions)

    def train_round(self) -> dict | None:
        """The updates after one finished episode; None while the buffer fills."""
        if len(self.buffer) < max(self.minimum_buffer, self.batch):
            return None
        stats = None
        for _ in range(self.updates):
            picked = self._sampler.sample(range(len(self.buffer)), self.batch)
            stats = self._update([self.buffer[i] for i in picked])
        if self.target_counter > TARGET_EVERY:
            self.target_counter = 1
            self.target1.load_state_dict(self.q1.state_dict())
            self.target2.load_state_dict(self.q2.state_dict())
        return stats

    def _update(self, batch: list[Transition]) -> dict:
        device = self.device
        obs = collate([t.now.policy for t in batch], device)
        next_obs = collate([t.after.policy for t in batch], device)
        critic = collate([t.now.critic for t in batch], device)
        next_critic = collate([t.after.critic for t in batch], device)
        action = torch.tensor([t.action for t in batch], device=device)[:, None, None]
        reward = torch.tensor([t.reward for t in batch], dtype=torch.float32, device=device)[:, None, None]
        done = torch.tensor([int(t.done) for t in batch], device=device)[:, None, None]
        warming = self.updates_done < self.warmup

        with torch.no_grad():
            q_values = torch.min(_q(self.q1, critic), _q(self.q2, critic))
        with torch.set_grad_enabled(not warming):
            logp = _logp(self.policy, obs)
        policy_loss = torch.sum(logp.exp().unsqueeze(2) * (self.log_alpha.exp().detach() * logp.unsqueeze(2)
                                                           - q_values), dim=1).mean()
        policy_norm = None
        if not warming:
            self.policy_optimizer.zero_grad()
            policy_loss.backward()
            policy_norm = torch.nn.utils.clip_grad_norm_(self.policy.parameters(), max_norm=100)
            self.policy_optimizer.step()

        with torch.no_grad():
            next_logp = _logp(self.policy, next_obs)
            next_q = torch.min(_q(self.target1, next_critic), _q(self.target2, next_critic))
            value = torch.sum(next_logp.unsqueeze(2).exp() * (next_q - self.log_alpha.exp() * next_logp.unsqueeze(2)),
                              dim=1).unsqueeze(1)
            target = reward + GAMMA * (1 - done) * value

        losses, norms = [], []
        for net, optimizer in ((self.q1, self.q1_optimizer), (self.q2, self.q2_optimizer)):
            loss = torch.nn.functional.mse_loss(torch.gather(_q(net, critic), 1, action), target)
            optimizer.zero_grad()
            loss.backward()
            norms.append(torch.nn.utils.clip_grad_norm_(net.parameters(), max_norm=20000))
            optimizer.step()
            losses.append(loss)

        entropy = (logp * logp.exp()).sum(dim=-1)
        if not warming:
            alpha_loss = -(self.log_alpha * (entropy.detach() + ENTROPY_TARGET)).mean()
            self.log_alpha_optimizer.zero_grad()
            alpha_loss.backward()
            self.log_alpha_optimizer.step()
        self.target_counter += 1
        self.updates_done += 1
        return {"q1_loss": losses[0].item(), "q2_loss": losses[1].item(), "policy_loss": policy_loss.item(),
                "entropy": -entropy.mean().item(), "value": value.mean().item(), "batch_reward": reward.mean().item(),
                "alpha": self.log_alpha.exp().item(), "q_grad_norm": norms[1].item(),
                "policy_grad_norm": None if policy_norm is None else policy_norm.item()}

    def save(self, path: str | Path) -> None:
        """Written whole or not at all. The replay buffer is not saved (the
        authors do not either); it refills before training goes on."""
        state = {"policy_model": self.policy.state_dict(), "q_net1_model": self.q1.state_dict(),
                 "q_net2_model": self.q2.state_dict(), "target1_model": self.target1.state_dict(),
                 "target2_model": self.target2.state_dict(), "log_alpha": self.log_alpha.detach().cpu(),
                 "policy_optimizer": self.policy_optimizer.state_dict(),
                 "q_net1_optimizer": self.q1_optimizer.state_dict(),
                 "q_net2_optimizer": self.q2_optimizer.state_dict(),
                 "log_alpha_optimizer": self.log_alpha_optimizer.state_dict(),
                 "episode": self.episode, "updates_done": self.updates_done,
                 "target_counter": self.target_counter}
        partial = Path(f"{path}.partial")
        torch.save(state, partial)
        os.replace(partial, path)


def _logp(net: torch.nn.Module, inputs: tuple) -> torch.Tensor:
    nodes, edges, current, node_mask, padding, edge_mask = inputs
    # The networks write into the padding mask, so give each call a copy.
    return net(nodes, edges, current, node_mask, padding.clone(), edge_mask)


def _q(net: torch.nn.Module, inputs: tuple) -> torch.Tensor:
    return _logp(net, inputs)[0]
