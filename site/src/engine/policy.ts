/**
 * The explorers' trained networks, run by onnxruntime-web. The inputs are those
 * of model_inputs in lab/darklab/robots.py, whose docstring describes them.
 */
import * as ort from 'onnxruntime-web/wasm';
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
export function setWasmFolder(url: string): void {
  ort.env.wasm.wasmPaths = url;
}

/** Reused input arrays, grown when a graph is larger than any before. */
class Inputs {
  private features = new Float32Array(0);
  private mask = new Float32Array(0);
  private readonly current = new BigInt64Array(1); // node 0: always the robot's
  private readonly edges = new BigInt64Array(K_NEAREST);
  private readonly padding = new BigInt64Array(K_NEAREST);

  feeds({ n, nodes, adj, utility, visited, current, neighbours }: Graph): Record<string, ort.Tensor> {
    if (this.features.length < 4 * n) this.features = new Float32Array(4 * n);
    if (this.mask.length < n * n) this.mask = new Float32Array(n * n);
    const features = this.features.subarray(0, 4 * n);
    const mask = this.mask.subarray(0, n * n);
    for (let i = 0; i < n; i++) {
      features[4 * i] = nodes[2 * i]! / 640;
      features[4 * i + 1] = nodes[2 * i + 1]! / 640;
      features[4 * i + 2] = utility[i]! / 50;
      features[4 * i + 3] = visited[i]!;
    }
    for (let i = 0; i < n * n; i++) mask[i] = adj[i] ? 0 : 1;
    this.current[0] = BigInt(current);
    this.edges.fill(0n);
    this.padding.fill(1n);
    this.edges[0] = BigInt(current);
    neighbours.forEach((node, i) => {
      this.edges[i + 1] = BigInt(node);
      this.padding[i + 1] = 0n;
    });
    return {
      node_inputs: new ort.Tensor('float32', features, [1, n, 4]),
      edge_mask: new ort.Tensor('float32', mask, [1, n, n]),
      current_index: new ort.Tensor('int64', this.current, [1, 1, 1]),
      edge_inputs: new ort.Tensor('int64', this.edges, [1, 1, K_NEAREST]),
      edge_padding_mask: new ort.Tensor('int64', this.padding, [1, 1, K_NEAREST]),
    };
  }
}

export async function loadPolicy(id: RobotId, bytes: ArrayBuffer): Promise<Policy> {
  if (id === 'hdplanner') throw new Error('the HDPlanner graph is not built yet');
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] });
  const inputs = new Inputs();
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
    async choose(g) {
      const logp = await scores(g);
      let best = 0;
      for (let i = 1; i < logp.length; i++) {
        const node = g.neighbours[i]!;
        if (logp[i]! > logp[best]! || (logp[i] === logp[best] && node < g.neighbours[best]!)) best = i;
      }
      return g.neighbours[best]!;
    },
  };
}
