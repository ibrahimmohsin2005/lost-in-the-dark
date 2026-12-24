/**
 * Step 5: ten mazes drawn by hand on the board, the sort a student would draw
 * (tests/fixtures/drawn.json), each raced by every explorer with no edits.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { decode } from '../src/engine/grid';
import { loadPolicy, type Policy, type RobotId } from '../src/engine/policy';
import { Race, type RaceState } from '../src/engine/race';
import { RACERS } from '../src/ui/racers';
import drawn from './fixtures/drawn.json';
import { modelBytes } from './parity/check';

const results: { maze: string; state: RaceState }[] = [];
beforeAll(async () => {
  const models: Partial<Record<RobotId, Policy>> = {};
  for (const id of RACERS) models[id] = await loadPolicy(id, modelBytes(id));
  for (const maze of drawn) {
    const race = new Race(decode(maze.code), models);
    for (let i = 0; i < 20_000 && !race.snapshot().done; i++) {
      await race.tick(100);
      // With no edits to come, whoever waits for one is finished.
      if (i === 0) race.finish();
    }
    results.push({ maze: maze.name, state: race.snapshot() });
  }
  console.table(
    results.map(({ maze, state }) => ({
      maze,
      ...Object.fromEntries(
        state.robots.map((r) => [r.id, `${r.end} ${Math.floor(r.share * 100)}% ${Math.round(r.distance / 16)} sq`]),
      ),
    })),
  );
}, 600_000);

describe('ten hand-drawn mazes', () => {
  it.each(RACERS)('%s explores at least 9 of them', (id) => {
    expect(results).toHaveLength(10);
    const explored = results.filter((r) => r.state.robots.find((x) => x.id === id)!.end === 'explored');
    expect(explored.length).toBeGreaterThanOrEqual(9);
  });
});
