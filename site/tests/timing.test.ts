import { expect, it } from 'vitest';
import { toPixels, type Maze } from '../src/engine/grid';
import { BeaconBuffers, buildBeacon } from '../src/engine/graphBeacon';
import { buildUniform, UniformBuffers, type Graph } from '../src/engine/graphUniform';
import { WIDTH } from '../src/engine/pixels';
import { loadPolicy, type RobotId } from '../src/engine/policy';
import { Belief, World, type Point } from '../src/engine/world';
import { modelBytes } from './parity/check';

const START: Point = [47, 39];

/** An open hall with a few pillars. */
function hall(): Maze {
  const cells = new Uint8Array(1200);
  for (let r = 1; r < 29; r++) cells.fill(1, r * 40 + 1, r * 40 + 39);
  for (let r = 4; r < 26; r += 5) for (let c = 4; c < 36; c += 6) cells[r * 40 + c] = 0;
  return { cells, start: { c: 2, r: 2 } };
}

/** The robot's sensor and graph builder. */
function setUp(id: RobotId): { belief: Belief; build: () => Graph } {
  if (id === 'hdplanner') {
    const belief = new Belief(80, 2);
    const buffers = new BeaconBuffers();
    return { belief, build: () => buildBeacon(belief, START, START, new Set(), 80, buffers) };
  }
  const belief = new Belief();
  const buffers = new UniformBuffers();
  return { belief, build: () => buildUniform(belief, START, new Set(), 3, buffers) };
}

it.each(['ariadne', 'large', 'hdplanner', 'ours'] as const)('%s decides at 250 nodes in under 150 ms', async (id) => {
  const policy = await loadPolicy(id, modelBytes(id));
  const maze = hall();
  const world = new World(maze);
  const pixels = toPixels(maze);
  const { belief, build } = setUp(id);
  belief.sense(world, START);
  // Make the hall known from the left until the graph has 250 nodes.
  for (let x = 0; build().n < 250; x += 2) {
    for (let y = 0; y < 480; y++) belief.grid.set(pixels.subarray(y * WIDTH + x, y * WIDTH + x + 2), y * WIDTH + x);
  }
  const times: number[] = [];
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const before = performance.now();
    belief.sense(world, START);
    const graph = build();
    await policy.choose(graph);
    times.push(performance.now() - before);
    n = graph.n;
  }
  const median = times.slice(2).sort((a, b) => a - b)[5]!; // the first two warm up
  console.log(`${id}: ${n} nodes, median decision ${median.toFixed(1)} ms`);
  expect(n).toBeGreaterThanOrEqual(250);
  expect(n).toBeLessThan(280);
  expect(median).toBeLessThan(150);
}, 60_000);
