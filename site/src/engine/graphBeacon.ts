/**
 * The graph HDPlanner decides on, rebuilt from the belief each time. The twin of
 * lab/darklab/graph_beacon.py, whose docstring is the specification (and lists
 * where it deliberately differs from the authors' code). Belief pixels are full
 * size; "half" means the 320 x 240 map its walks and frontiers are on.
 *
 * Derived from agent.py, local_node_manager_quadtree.py and utils.py of
 * HDPlanner, Copyright (c) 2024 MARMot Lab @ NUS-ME, MIT licence (see
 * public/models/LICENSE-hdplanner.txt).
 */
import type { Graph } from './graphUniform';
import { FREE_PX, HEIGHT, SENSOR_RANGE, UNKNOWN_PX, walkClear, WALL_PX, WIDTH } from './pixels';
import { frontierPoints, type Belief, type Point } from './world';

const SPACING = 20; // full px between nodes
const STEPS = 2; // edges reach this many lattice steps per axis
const THIN_FROM = 20;
const THIN_RADIUS = 50; // half pixels
export const MAX_BEACONS = 25;
const HALF_WIDTH = WIDTH / 2;
const HALF_HEIGHT = HEIGHT / 2;
const MAX_NODES = (WIDTH / SPACING) * (HEIGHT / SPACING);

export interface BeaconGraph extends Graph {
  beacons: number[]; // node indices, ascending
}

/** Room for the largest graph, reused between decisions. */
export class BeaconBuffers {
  readonly nodes = new Int32Array(2 * MAX_NODES);
  readonly adj = new Uint8Array(MAX_NODES * MAX_NODES);
  readonly utility = new Int32Array(MAX_NODES);
  readonly visited = new Uint8Array(MAX_NODES);
  readonly index = new Int32Array(MAX_NODES); // node at each lattice point, or -1
  // The half map as walkClear reads it: FREE_PX where known free.
  readonly free = new Uint8Array(HALF_WIDTH * HALF_HEIGHT);
  readonly isFree = new Uint8Array(HALF_WIDTH * HALF_HEIGHT);
  readonly unknown = new Uint8Array(HALF_WIDTH * HALF_HEIGHT);
}

/** A half pixel is wall if any of its four is wall, else unknown if any is, else free. */
function halfMaps(grid: Uint8Array, { free, isFree, unknown }: BeaconBuffers): void {
  for (let y = 0; y < HALF_HEIGHT; y++) {
    for (let x = 0; x < HALF_WIDTH; x++) {
      const at = 2 * y * WIDTH + 2 * x;
      const a = grid[at]!;
      const b = grid[at + 1]!;
      const c = grid[at + WIDTH]!;
      const d = grid[at + WIDTH + 1]!;
      const i = y * HALF_WIDTH + x;
      const wall = a === WALL_PX || b === WALL_PX || c === WALL_PX || d === WALL_PX;
      const unseen = !wall && (a === UNKNOWN_PX || b === UNKNOWN_PX || c === UNKNOWN_PX || d === UNKNOWN_PX);
      unknown[i] = unseen ? 1 : 0;
      isFree[i] = wall || unseen ? 0 : 1;
      free[i] = wall || unseen ? UNKNOWN_PX : FREE_PX;
    }
  }
}

/**
 * `origin` is the explorer's start, which fixes the lattice; `visited` holds
 * y * 640 + x of every position it has been at. The result is a view into
 * `buffers`, valid until they are used again.
 */
export function buildBeacon(
  belief: Belief, pos: Point, origin: Point, visited: ReadonlySet<number>,
  sensorPx = SENSOR_RANGE, buffers = new BeaconBuffers(),
): BeaconGraph {
  halfMaps(belief.grid, buffers);
  const { free, index } = buffers;
  const clear = (ax: number, ay: number, bx: number, by: number) =>
    walkClear(free, HALF_WIDTH, ax >> 1, ay >> 1, bx >> 1, by >> 1);

  // Nodes: the lattice points on known free half pixels, ordered by x then y.
  const x0 = origin[0] % SPACING;
  const y0 = origin[1] % SPACING;
  const columns = Math.ceil((WIDTH - x0) / SPACING);
  const rows = Math.ceil((HEIGHT - y0) / SPACING);
  let n = 0;
  let current = -1;
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const x = x0 + i * SPACING;
      const y = y0 + j * SPACING;
      index[i * rows + j] = -1;
      if (free[(y >> 1) * HALF_WIDTH + (x >> 1)] !== FREE_PX) continue;
      if (x === pos[0] && y === pos[1]) current = n;
      buffers.nodes[2 * n] = x;
      buffers.nodes[2 * n + 1] = y;
      index[i * rows + j] = n++;
    }
  }
  if (current < 0) throw new Error('the explorer is not on a node');
  const nodes = buffers.nodes.subarray(0, 2 * n);
  const adj = buffers.adj.subarray(0, n * n).fill(0);
  const utility = buffers.utility.subarray(0, n).fill(0);
  const seen = buffers.visited.subarray(0, n);

  // Edges: within two lattice steps per axis, clear walking either way.
  for (let a = 0; a < n; a++) {
    const x = nodes[2 * a]!;
    const y = nodes[2 * a + 1]!;
    const i = (x - x0) / SPACING;
    const j = (y - y0) / SPACING;
    for (let u = Math.max(i - STEPS, 0); u <= Math.min(i + STEPS, columns - 1); u++) {
      for (let v = Math.max(j - STEPS, 0); v <= Math.min(j + STEPS, rows - 1); v++) {
        const b = index[u * rows + v]!;
        if (b < 0 || !clear(x, y, nodes[2 * b]!, nodes[2 * b + 1]!)) continue;
        adj[a * n + b] = 1;
        adj[b * n + a] = 1;
      }
    }
  }

  // Moves: the edges, less those a full-size walk shows run into a known wall.
  const neighbours: number[] = [];
  for (let b = 0; b < n; b++) {
    if (b !== current && adj[current * n + b]
      && walkClear(belief.grid, WIDTH, pos[0], pos[1], nodes[2 * b]!, nodes[2 * b + 1]!, UNKNOWN_PX)) {
      neighbours.push(b);
    }
  }

  const frontiers = frontierPoints(buffers.isFree, buffers.unknown, HALF_WIDTH, HALF_HEIGHT);
  const candidates: number[] = [];
  for (let a = 0; a < n; a++) {
    const x = nodes[2 * a]!;
    const y = nodes[2 * a + 1]!;
    seen[a] = visited.has(y * WIDTH + x) ? 1 : 0;
    if (seen[a]) continue;
    let visible = 0;
    for (let f = 0; f < frontiers.length; f += 2) {
      const fx = frontiers[f]!;
      const fy = frontiers[f + 1]!;
      const d2 = (fx - (x >> 1)) ** 2 + (fy - (y >> 1)) ** 2;
      if (25 * d2 < 4 * sensorPx * sensorPx && walkClear(free, HALF_WIDTH, x >> 1, y >> 1, fx, fy)) visible++;
    }
    if (visible > 1) {
      utility[a] = visible;
      candidates.push(a);
    }
  }
  const beacons = candidates.length >= THIN_FROM ? thin(free, nodes, candidates) : candidates;
  return {
    n, nodes, adj, utility, visited: seen, current, neighbours, beacons: beacons.slice(0, MAX_BEACONS),
  };
}

/**
 * Take the candidates in order; one not yet dropped is kept and drops every
 * candidate within 20 m that it has a clear walk to.
 */
function thin(free: Uint8Array, nodes: Int32Array, candidates: number[]): number[] {
  const half = (node: number): Point => [nodes[2 * node]! >> 1, nodes[2 * node + 1]! >> 1];
  const dropped = new Set<number>();
  const kept: number[] = [];
  for (const node of candidates) {
    if (dropped.has(node)) continue;
    kept.push(node);
    const [x, y] = half(node);
    for (const other of candidates) {
      const [u, v] = half(other);
      if ((u - x) ** 2 + (v - y) ** 2 <= THIN_RADIUS ** 2 && walkClear(free, HALF_WIDTH, x, y, u, v)) {
        dropped.add(other);
      }
    }
  }
  return kept;
}
