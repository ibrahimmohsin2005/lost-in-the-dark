import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blankTally, changedRace, policies } from './drive';

export const SHARDS = 8;
/** Changed races in one shard; each races all three models. */
export const PER_SHARD = Number(process.env.CROSSING_RACES ?? 42);
export const RESULTS = new URL('../../node_modules/.cache/crossings/', import.meta.url);

export function shard(k: number): void {
  it(`${PER_SHARD} changed races, shard ${k + 1} of ${SHARDS}`, async () => {
    const models = await policies();
    const tally = blankTally();
    for (let i = 0; i < PER_SHARD; i++) await changedRace(k * 100_000 + i, models, tally);
    mkdirSync(RESULTS, { recursive: true });
    writeFileSync(new URL(`shard-${k}.json`, RESULTS), JSON.stringify(tally));
    for (const count of Object.values(tally.robots)) {
      expect({ crossings: count.crossings, jumps: count.jumps }).toEqual({ crossings: 0, jumps: 0 });
    }
  });
}
