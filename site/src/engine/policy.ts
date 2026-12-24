/**
 * The explorers' trained networks, run by onnxruntime-web. The inputs are those
 * of model_inputs in lab/darklab/robots.py, whose docstring describes them: one
 * set for the uniform graph and one for HDPlanner's beacon graph.
 */
import * as ort from 'onnxruntime-web/wasm';
import { MAX_BEACONS, type BeaconGraph } from './graphBeacon';
import { K_NEAREST, type Graph } from './graphUniform';

// No worker threads: they need server headers, and one order of sums on every run.
ort.env.wasm.numThreads = 1;

export type RobotId = 'ariadne' | 'large' | 'hdplanner' | 'ours';

export interface Policy {
  /** Log-probability of each of g.neighbours, in the same order. */
  scores(g: Graph): Promise<Float32Array>;
  /** The best-scoring node; ties go to the lowest node index. */
  choose(g: Graph): Promise<number>;
}

/**
 * The browser must be told where this site keeps the WASM files (public/ort, see
 * scripts/copy-assets.mjs). Node finds them in node_modules by itself.
 */
export function setRuntime(folder: string, binary: ArrayBuffer): void {
  ort.env.wasm.wasmPaths = folder;
  // Already fetched, with its progress shown: onnxruntime does not fetch it again.
  ort.env.wasm.wasmBinary = binary;
}

const BEACON_SLOTS = 25;

/** Reused input arrays, grown when a graph is larger than any before. */
class Inputs {
  private features = new Float32Array(0);
  private mask = new Float32Array(0);
  private readonly current = new BigInt64Array(1);
  private readonly edges: BigInt64Array;
  private readonly padding: BigInt64Array;
  private readonly centres = new BigInt64Array(MAX_BEACONS);
  private readonly centreMask = new BigInt64Array(MAX_BEACONS);

  constructor(private readonly beacon: boolean) {
    const slots = beacon ? BEACON_SLOTS : K_NEAREST;
    this.edges = new BigInt64Array(slots);
    this.padding = new BigInt64Array(slots);
  }

  feeds(g: Graph): Record<string, ort.Tensor> {
    const { n, nodes, adj, utility, visited, current, neighbours } = g;
    const width = this.beacon ? 5 : 4;
    if (this.features.length < width * n) this.features = new Float32Array(width * n);
    if (this.mask.length < n * n) this.mask = new Float32Array(n * n);
    const features = this.features.subarray(0, width * n);
    const mask = this.mask.subarray(0, n * n);
    for (let i = 0; i < n; i++) {
      if (this.beacon) {
        features[5 * i] = (nodes[2 * i]! - nodes[2 * current]!) / 300;
        features[5 * i + 1] = (nodes[2 * i + 1]! - nodes[2 * current + 1]!) / 300;
        features[5 * i + 2] = utility[i]!;
        features[5 * i + 3] = visited[i]!;
        features[5 * i + 4] = 0;
      } else {
        features[4 * i] = nodes[2 * i]! / 640;
        features[4 * i + 1] = nodes[2 * i + 1]! / 640;
        features[4 * i + 2] = utility[i]! / 50;
        features[4 * i + 3] = visited[i]!;
      }
    }
    for (let i = 0; i < n * n; i++) mask[i] = adj[i] ? 0 : 1;

    const slots = this.edges.length;
    this.current[0] = BigInt(current);
    this.edges.fill(0n);
    this.padding.fill(1n);
    this.edges[0] = BigInt(current);
    neighbours.forEach((node, i) => {
      this.edges[i + 1] = BigInt(node);
      this.padding[i + 1] = 0n;
    });
    const feeds: Record<string, ort.Tensor> = {
      node_inputs: new ort.Tensor('float32', features, [1, n, width]),
      edge_mask: new ort.Tensor('float32', mask, [1, n, n]),
      current_index: new ort.Tensor('int64', this.current, [1, 1, 1]),
      edge_inputs: new ort.Tensor('int64', this.edges, this.beacon ? [1, slots, 1] : [1, 1, slots]),
      edge_padding_mask: new ort.Tensor('int64', this.padding, [1, 1, slots]),
    };
    if (!this.beacon) return feeds;

    this.centres.fill(0n);
    (g as BeaconGraph).beacons.forEach((node, i) => {
      this.centres[i] = BigInt(node);
      features[5 * node + 4] = 1;
    });
    // 1 wherever the slot holds 0, so node 0 is never picked as a beacon (as the authors have it).
    this.centres.forEach((node, i) => {
      this.centreMask[i] = node === 0n ? 1n : 0n;
    });
    feeds.center_index = new ort.Tensor('int64', this.centres, [1, 1, MAX_BEACONS]);
    feeds.center_mask = new ort.Tensor('int64', this.centreMask, [1, 1, MAX_BEACONS]);
    return feeds;
  }
}

/** The best-scoring move; ties go to the lowest node index. */
export function bestMove(neighbours: readonly number[], scores: Float32Array): number {
  let best = 0;
  for (let i = 1; i < neighbours.length; i++) {
    if (scores[i]! > scores[best]! || (scores[i] === scores[best] && neighbours[i]! < neighbours[best]!)) best = i;
  }
  return neighbours[best]!;
}

export async function loadPolicy(id: RobotId, bytes: ArrayBuffer): Promise<Policy> {
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] });
  const inputs = new Inputs(id === 'hdplanner');
  // Calls take turns: they share the input arrays.
  let last: Promise<unknown> = Promise.resolve();
  const scores = (g: Graph): Promise<Float32Array> => {
    const run = async () => {
      const { logp } = await session.run(inputs.feeds(g), ['logp']);
      return (logp!.data as Float32Array).slice(1, 1 + g.neighbours.length);
    };
    const result = last.then(run, run);
    last = result;
    return result;
  };
  return {
    scores,
    choose: async (g) => bestMove(g.neighbours, await scores(g)),
  };
}
