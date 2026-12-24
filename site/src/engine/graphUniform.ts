/**
 * The graph ARiADNE and Large-Scale decide on, rebuilt from the belief each time.
 * The twin of lab/darklab/graph_uniform.py, whose docstring is the specification.
 *
 * Derived from graph_generator.py and node.py of ARiADNE, Copyright (c) 2023
 * MARMot Lab @ NUS-ME, MIT licence (see public/models/LICENSE-ariadne.txt).
 */
import { FREE_PX, HEIGHT, SENSOR_RANGE, walkClear, WIDTH } from './pixels';
import type { Belief, Point } from './world';

const LATTICE = 30;
export const K_NEAREST = 20;
const MAX_EDGE = 78;
const UTILITY_RANGE = SENSOR_RANGE - 10;
const MAX_NODES = LATTICE * LATTICE + 1; // the lattice and the robot

export interface Graph {
  n: number;
  nodes: Int32Array; // x, y of each node
  adj: Uint8Array; // n * n, adj[i * n + j] = 1 for the edge i -> j
  utility: Int32Array;
  visited: Uint8Array;
  current: number; // the robot's node
  neighbours: number[]; // the robot's moves, ordered by (distance, index)
}

/** Room for the largest graph, reused between decisions. */
export class UniformBuffers {
  readonly nodes = new Int32Array(2 * MAX_NODES);
  readonly adj = new Uint8Array(MAX_NODES * MAX_NODES);
  readonly utility = new Int32Array(MAX_NODES);
  readonly visited = new Uint8Array(MAX_NODES);
}

/** The lattice as x, y pairs, ordered by x then y. 29 is odd, so no rounding ties. */
export function uniformPoints(): Int32Array {
  const steps = LATTICE - 1;
  const at = (i: number, size: number) => Math.floor((2 * i * (size - 1) + steps) / (2 * steps));
  const points = new Int32Array(2 * LATTICE * LATTICE);
  for (let i = 0; i < LATTICE; i++) {
    for (let j = 0; j < LATTICE; j++) {
      points.set([at(i, WIDTH), at(j, HEIGHT)], 2 * (i * LATTICE + j));
    }
  }
  return points;
}

const LATTICE_POINTS = uniformPoints();

/**
 * `visited` holds y * 640 + x of every position the robot has been at. The result
 * is a view into `buffers`, valid until they are used again.
 */
export function buildUniform(
  belief: Belief, pos: Point, visited: ReadonlySet<number>, minUtility: number,
  buffers = new UniformBuffers(),
): Graph {
  const grid = belief.grid;
  const all = buffers.nodes;
  all[0] = pos[0];
  all[1] = pos[1];
  let n = 1;
  for (let i = 0; i < LATTICE_POINTS.length; i += 2) {
    const x = LATTICE_POINTS[i]!;
    const y = LATTICE_POINTS[i + 1]!;
    if (grid[y * WIDTH + x] !== FREE_PX || (x === pos[0] && y === pos[1])) continue;
    all[2 * n] = x;
    all[2 * n + 1] = y;
    n++;
  }
  const nodes = all.subarray(0, 2 * n);
  const adj = buffers.adj.subarray(0, n * n).fill(0);
  const utility = buffers.utility.subarray(0, n);
  const seen = buffers.visited.subarray(0, n);
  const neighbours: number[] = [];
  const frontiers = belief.frontiers();

  const nearest = new Int32Array(K_NEAREST);
  const distance = new Int32Array(K_NEAREST);
  for (let i = 0; i < n; i++) {
    const x = nodes[2 * i]!;
    const y = nodes[2 * i + 1]!;
    // The 20 nearest within MAX_EDGE; equal distances stay in node-index order.
    let count = 0;
    for (let j = 0; j < n; j++) {
      const dx = nodes[2 * j]! - x;
      const dy = nodes[2 * j + 1]! - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > MAX_EDGE * MAX_EDGE || (count === K_NEAREST && d2 >= distance[K_NEAREST - 1]!)) continue;
      let k = count < K_NEAREST ? count++ : K_NEAREST - 1;
      for (; k > 0 && distance[k - 1]! > d2; k--) {
        distance[k] = distance[k - 1]!;
        nearest[k] = nearest[k - 1]!;
      }
      distance[k] = d2;
      nearest[k] = j;
    }
    for (let k = 0; k < count; k++) {
      const j = nearest[k]!;
      if (!walkClear(grid, WIDTH, x, y, nodes[2 * j]!, nodes[2 * j + 1]!)) continue;
      adj[i * n + j] = 1;
      if (i === 0 && j !== 0) neighbours.push(j);
    }

    let visible = 0;
    for (let f = 0; f < frontiers.length; f += 2) {
      const fx = frontiers[f]!;
      const fy = frontiers[f + 1]!;
      if ((fx - x) ** 2 + (fy - y) ** 2 < UTILITY_RANGE * UTILITY_RANGE
        && walkClear(grid, WIDTH, x, y, fx, fy)) visible++;
    }
    seen[i] = visited.has(y * WIDTH + x) ? 1 : 0;
    utility[i] = visible < minUtility || seen[i] ? 0 : visible;
  }
  return { n, nodes, adj, utility, visited: seen, current: 0, neighbours };
}
