import numpy as np
import pytest

torch = pytest.importorskip("torch")

from darklab.export import export, load_network  # noqa: E402
from darklab.robots import MODELS, Policy, model_inputs  # noqa: E402
from darklab.graph_uniform import Graph  # noqa: E402
from darklab.graph_beacon import BeaconGraph  # noqa: E402
from conftest import LAB  # noqa: E402

ROBOTS = ("ariadne", "large")


@pytest.fixture(scope="module", autouse=True)
def vendor():
    if not (LAB / "vendor").exists():
        pytest.skip("lab/vendor is absent: run lab/scripts/fetch_vendor.sh")


def random_graph(n: int, seed: int) -> Graph:
    rng = np.random.default_rng(seed)
    nodes = rng.integers(0, 480, size=(n, 2))
    adj = rng.random((n, n)) < 15 / n
    np.fill_diagonal(adj, True)
    neighbours = [int(j) for j in rng.choice(np.arange(1, n), size=rng.integers(1, min(20, n)), replace=False)]
    adj[0] = False
    adj[0, [0, *neighbours]] = True
    return Graph(nodes, adj, rng.integers(0, 40, size=n), rng.random(n) < 0.3, 0, neighbours)


def random_beacon_graph(n: int, seed: int) -> BeaconGraph:
    graph = random_graph(n, seed)
    rng = np.random.default_rng(seed + 100)
    graph.utility[rng.choice(n, size=n // 2, replace=False)] = 0
    beacons = np.nonzero(graph.utility)[0][:25].tolist()
    return BeaconGraph(**vars(graph), beacons=beacons)


def torch_scores(network, graph: Graph) -> np.ndarray:
    feed = {name: torch.from_numpy(value.copy()) for name, value in model_inputs(graph).items()}
    with torch.no_grad():
        if isinstance(graph, BeaconGraph):
            logp = network(feed["node_inputs"], feed["edge_inputs"], feed["current_index"],
                           feed["center_index"], None, feed["edge_padding_mask"],
                           feed["edge_mask"], feed["center_mask"])[1]
        else:
            logp = network(feed["node_inputs"], feed["edge_inputs"], feed["current_index"],
                           None, feed["edge_padding_mask"], feed["edge_mask"])
    return logp[0, 1:1 + len(graph.neighbours)].numpy()


def test_inputs_follow_the_authors():
    graph = random_graph(30, 0)
    feed = model_inputs(graph)
    i = 7
    assert feed["node_inputs"].dtype == np.float32
    assert np.array_equal(feed["node_inputs"][0, i], np.array(
        [graph.nodes[i, 0] / 640, graph.nodes[i, 1] / 640, graph.utility[i] / 50, graph.visited[i]],
        dtype=np.float32))
    assert np.array_equal(feed["edge_mask"][0] == 0, graph.adj)
    k = 1 + len(graph.neighbours)
    assert feed["edge_inputs"][0, 0, :k].tolist() == [0, *graph.neighbours]
    assert feed["edge_padding_mask"][0, 0].tolist() == [1] + [0] * (k - 1) + [1] * (20 - k)


def test_node_0_as_a_neighbour_is_not_masked():
    graph = random_graph(10, 1)
    graph.current, graph.neighbours = 3, [0, 5]
    feed = model_inputs(graph)
    assert feed["edge_inputs"][0, 0, :3].tolist() == [3, 0, 5]
    assert feed["edge_padding_mask"][0, 0, :4].tolist() == [1, 0, 0, 1]


@pytest.mark.parametrize("robot", [*ROBOTS, "hdplanner"])
def test_exported_and_committed_models_match_pytorch(robot, tmp_path):
    network = load_network(robot)
    fresh = Policy(robot, export(robot, tmp_path))
    committed = Policy(robot)
    for seed, n in enumerate((40, 150, 400)):
        graph = (random_beacon_graph if robot == "hdplanner" else random_graph)(n, seed)
        expected = torch_scores(network, graph)
        for policy in (fresh, committed):
            got = policy.scores(graph)
            assert got.shape == (len(graph.neighbours),)
            assert np.abs(got - expected).max() < 1e-4


@pytest.mark.parametrize("robot", [*ROBOTS, "hdplanner"])
def test_the_licence_sits_beside_the_model(robot):
    assert "MARMot Lab" in (MODELS / f"LICENSE-{robot}.txt").read_text()


def test_choose_breaks_ties_with_the_lowest_node_index(monkeypatch):
    policy = Policy.__new__(Policy)
    monkeypatch.setattr(policy, "scores", lambda graph: np.array([-1.0, -0.5, -0.5]), raising=False)
    graph = random_graph(10, 2)
    graph.neighbours = [2, 8, 4]
    assert policy.choose(graph) == 4
