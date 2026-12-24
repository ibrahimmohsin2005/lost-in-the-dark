/**
 * The checker has to be able to fail: with the referee switched off it must
 * report crossings. And the maze that showed the bug in an early test.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { decode } from '../../src/engine/grid';
import type { Policy } from '../../src/engine/policy';
import { World } from '../../src/engine/world';
import { blankTally, changedRace, policies, ROBOTS, type Tally } from './drive';

/** test/img_9973.png of the authors, number 27 counting back from the last name. */
const BAD_CASE = '1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPwAAAAA_AAAAPD8AAAA8PwAAADw_AAAAPD8AAAA8PwAAADw_AAAAP_8AAAA__wAAADgMAAAAOAwAA_A4DAAD8DgMAAPwOA_AA____8AD____wAPw___gAP___-AA___PwAAAD_4AAAAP_gAAAAAAAAAAAAAAAAAAAAAAAAAAAAExg';

let models: Record<string, Policy>;
beforeAll(async () => {
  models = await policies();
});

const total = (tally: Tally, key: 'crossings' | 'jumps' | 'bounces') =>
  ROBOTS.reduce((n, id) => n + tally.robots[id]![key], 0);

async function badCase(): Promise<Tally> {
  const tally = blankTally();
  for (let seed = 1; seed <= 8; seed++) await changedRace(seed, models, tally, decode(BAD_CASE));
  return tally;
}

describe('the known bad maze, with walls and holes', () => {
  it('has no crossing', async () => {
    const tally = await badCase();
    expect(tally.edits.drop).toBeGreaterThan(10);
    expect(tally.edits.smash).toBeGreaterThan(3);
    expect(total(tally, 'bounces')).toBeGreaterThan(5);
    expect([total(tally, 'crossings'), total(tally, 'jumps')]).toEqual([0, 0]);
  });

  it('is caught by the checker when the referee is switched off', async () => {
    // The referee asks segmentClear before every move and after every edit.
    const off = vi.spyOn(World.prototype, 'segmentClear').mockReturnValue(true);
    const tally = blankTally();
    // HDPlanner's graph cannot be built from inside a wall, so it sits this out.
    const { hdplanner: _hdplanner, ...rest } = models;
    for (let seed = 1; seed <= 8; seed++) await changedRace(seed, rest, tally, decode(BAD_CASE));
    off.mockRestore();
    console.log(`referee off: ${total(tally, 'crossings')} ticks with a crossing`);
    expect(total(tally, 'crossings')).toBeGreaterThan(0);
  });
});
