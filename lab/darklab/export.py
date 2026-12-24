"""Turn the authors' checkpoints into the ONNX models the site runs.

Usage: python -m darklab.export
The inputs and output are described in darklab.robots. Only the policy network
is exported. The authors' MIT licence is copied beside each model.
"""
import importlib.util
import shutil
from pathlib import Path

import torch

from darklab.robots import MODELS

VENDOR = Path(__file__).resolve().parents[1] / "vendor"
CHECKPOINTS = {
    "ariadne": "model/ae_clean/checkpoint.pth",
    "large": "model/ae_ground_truth_critic_trained/checkpoint.pth",
}
INPUTS = ["node_inputs", "edge_inputs", "current_index", "edge_padding_mask", "edge_mask"]


def load_network(robot_id: str) -> torch.nn.Module:
    """The authors' PolicyNet with their trained weights."""
    spec = importlib.util.spec_from_file_location(f"{robot_id}_model", VENDOR / robot_id / "model.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    network = module.PolicyNet(4, 128)
    checkpoint = torch.load(VENDOR / robot_id / CHECKPOINTS[robot_id], map_location="cpu",
                            weights_only=True)
    network.load_state_dict(checkpoint["policy_model"])
    return network.eval()


class _Exported(torch.nn.Module):
    def __init__(self, network: torch.nn.Module) -> None:
        super().__init__()
        self.network = network

    def forward(self, node_inputs, edge_inputs, current_index, edge_padding_mask, edge_mask):
        # The network writes into the padding mask, so give it a copy.
        return self.network(node_inputs, edge_inputs, current_index, None,
                            edge_padding_mask.clone(), edge_mask)


def export(robot_id: str, folder: Path = MODELS) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{robot_id}.onnx"
    n = 50
    example = (
        torch.zeros(1, n, 4),
        torch.zeros(1, 1, 20, dtype=torch.int64),
        torch.zeros(1, 1, 1, dtype=torch.int64),
        torch.zeros(1, 1, 20, dtype=torch.int64),
        torch.zeros(1, n, n),
    )
    torch.onnx.export(
        _Exported(load_network(robot_id)), example, str(path), opset_version=17, dynamo=False,
        input_names=INPUTS, output_names=["logp"],
        dynamic_axes={"node_inputs": {1: "n"}, "edge_mask": {1: "n", 2: "n"}},
    )
    shutil.copyfile(VENDOR / robot_id / "LICENSE", folder / f"LICENSE-{robot_id}.txt")
    return path


def main() -> None:
    for robot_id in CHECKPOINTS:
        print(f"wrote {export(robot_id)}")


if __name__ == "__main__":
    main()
