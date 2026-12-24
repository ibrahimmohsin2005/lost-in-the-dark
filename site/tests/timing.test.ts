import { expect, it } from 'vitest';
import { toPixels, type Maze } from '../src/engine/grid';
import { buildUniform, UniformBuffers, uniformPoints } from '../src/engine/graphUniform';
import { FREE_PX, WIDTH } from '../src/engine/pixels';
import { loadPolicy } from '../src/engine/policy';
import { Belief, World } from '../src/engine/world';
import { modelBytes } from './parity/check';

/** An open hall with a few pillars, known up to the column that gives 250 nodes. */
function hall(): { world: World; belief: Belief } {
  const cells = new Uint8Array(1200);
  for (let r = 1; r < 29; r++) cells.fill(1, r * 40 + 1, r * 40 + 39);
  for (let r = 4; r < 26; r += 5) for (let c = 4; c < 36; c += 6) cells[r * 40 + c] = 0;
  const maze: Maze = { cells, start: { c: 2, r: 2 } };
  const world = new World(maze);
  const belief = new Belief();
  const pixels = toPixels(maze);
  const points = uniformPoints();
  let nodes = 1; // the explorer's own
  for (let x = 0; x < WIDTH && nodes < 250; x++) {
    for (let y = 0; y < 480; y++) belief.grid[y * WIDTH + x] = pixels[y * WIDTH + x]!;
    for (let i = 0; i < points.length; i += 2) {
      if (points[i] === x && pixels[points[i + 1]! * WIDTH + x] === FREE_PX) nodes++;
    }
  }
  return { world, belief };
}

it.each(['ariadne', 'large'] as const)('%s decides at 250 nodes in under 150 ms', async (id) => {
  const policy = await loadPolicy(id, modelBytes(id));
  const { world, belief } = hall();
  const buffers = new UniformBuffers();
  const times: number[] = [];
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const before = performance.now();
    belief.sense(world, [47, 39]);
    const graph = buildUniform(belief, [47, 39], new Set(), 3, buffers);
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
