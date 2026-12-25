"""Turn the authors' checkpoints into the ONNX models the site runs.

Usage: python -m darklab.export [robot ...]
The inputs and output are described in darklab.robots. Only the policy network
is exported. The authors' MIT licence is copied beside each model. HDPlanner's pinned commit
has no licence file, so it is copied from the one kept here (taken from the
`main` branch of the same repository).
"""
import importlib.util
import shutil
import sys
from pathlib import Path

import torch

from darklab.robots import MODELS

VENDOR = Path(__file__).resolve().parents[1] / "vendor"
CHECKPOINTS = {
    "ariadne": "model/ae_clean/checkpoint.pth",
    "large": "model/ae_ground_truth_critic_trained/checkpoint.pth",
    "hdplanner": "model/HDPlanner_exploration/checkpoint.pth",
}
INPUTS = ["node_inputs", "edge_inputs", "current_index", "edge_padding_mask", "edge_mask"]
BEACON_INPUTS = [*INPUTS, "center_index", "center_mask"]
HDPLANNER_LICENCE = Path(__file__).with_name("LICENSE-HDPlanner.txt")


def _module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_network(robot_id: str) -> torch.nn.Module:
    """The authors' PolicyNet with their trained weights."""
    folder = VENDOR / robot_id
    if robot_id == "hdplanner":
        # Its model.py does `from parameter import *`.
        before = sys.modules.get("parameter")
        sys.modules["parameter"] = _module("parameter", folder / "parameter.py")
        try:
            network = _module(f"{robot_id}_model", folder / "model.py").PolicyNet(5, 128)
        finally:
            del sys.modules["parameter"]
            if before:
                sys.modules["parameter"] = before
    else:
        network = _module(f"{robot_id}_model", folder / "model.py").PolicyNet(4, 128)
    checkpoint = torch.load(folder / CHECKPOINTS[robot_id], map_location="cpu", weights_only=True)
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


class _ExportedBeacon(_Exported):
    def forward(self, node_inputs, edge_inputs, current_index, edge_padding_mask, edge_mask,
                center_index, center_mask):
        return self.network(node_inputs, edge_inputs, current_index, center_index, None,
                            edge_padding_mask.clone(), edge_mask, center_mask)[1]


def export_network(network: torch.nn.Module, path: Path, beacon: bool = False) -> None:
    """Write a PolicyNet as the ONNX model darklab.robots.Policy runs."""
    n = 50
    features, slots = (5, 25) if beacon else (4, 20)
    example = (
        torch.zeros(1, n, features),
        torch.zeros(*((1, slots, 1) if beacon else (1, 1, slots)), dtype=torch.int64),
        torch.zeros(1, 1, 1, dtype=torch.int64),
        torch.zeros(1, 1, slots, dtype=torch.int64),
        torch.zeros(1, n, n),
    )
    if beacon:
        example += (torch.zeros(1, 1, slots, dtype=torch.int64), torch.zeros(1, 1, slots, dtype=torch.int64))
    torch.onnx.export(
        (_ExportedBeacon if beacon else _Exported)(network), example, str(path),
        opset_version=17, dynamo=False,
        input_names=BEACON_INPUTS if beacon else INPUTS, output_names=["logp"],
        dynamic_axes={"node_inputs": {1: "n"}, "edge_mask": {1: "n", 2: "n"}},
    )


def export(robot_id: str, folder: Path = MODELS) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{robot_id}.onnx"
    export_network(load_network(robot_id), path, beacon=robot_id == "hdplanner")
    beacon = robot_id == "hdplanner"
    shutil.copyfile(HDPLANNER_LICENCE if beacon else VENDOR / robot_id / "LICENSE",
                    folder / f"LICENSE-{robot_id}.txt")
    return path


def main() -> None:
    for robot_id in sys.argv[1:] or CHECKPOINTS:
        print(f"wrote {export(robot_id)}")


if __name__ == "__main__":
    main()
