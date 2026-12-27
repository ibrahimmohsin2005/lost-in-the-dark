/** The parity fixtures must go on covering what they were written to cover. */
import { describe, expect, it } from 'vitest';
import ariadne from '../fixtures/parity-ariadne.json';
import hdplanner from '../fixtures/parity-hdplanner.json';
import large from '../fixtures/parity-large.json';
import ours from '../fixtures/parity-ours.json';

describe.each(Object.entries({ ariadne, large, hdplanner, ours }))('%s fixtures', (id, { races, extra }) => {
  it('keep 50 races, the last 25 with edits', () => {
    expect(races).toHaveLength(50);
    expect(races.map((r) => r.edits.length > 0)).toEqual(races.map((_, i) => i >= 25));
  });

  // `ours` waits by the same code as large, so it has none.
  it.skipIf(id === 'ours')('keep 3 extra races that wait and then move again', () => {
    expect(extra).toHaveLength(3);
    for (const { path, refused } of extra) {
      expect(refused).toBe(0); // so a step that goes nowhere is a wait
      const still = path.map((p, i) => i > 0 && p.join() === path[i - 1]!.join());
      const waited = still.indexOf(true);
      expect(waited).toBeGreaterThan(0);
      expect(still.slice(waited).includes(false)).toBe(true);
    }
  });
});
