/**
 * Replays the races that lab/darklab/fixtures.py ran in Python and requires the
 * same ones here: every graph, every move and the way each race ends. The races
 * are shared out over five test files so that Vitest runs them side by side.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { decode } from '../../src/engine/grid';
import { loadPolicy, type Policy } from '../../src/engine/policy';
import { runRace, type Edit, type Trace } from '../../src/engine/world';
import hdplanner from '../fixtures/parity-hdplanner.json';
import ariadne from '../fixtures/parity-ariadne.json';
import large from '../fixtures/parity-large.json';
import ours from '../fixtures/parity-ours.json';

export const SHARDS = 5;
export const ROBOTS = ['ariadne', 'large', 'hdplanner', 'ours'] as const;
const FIXTURES = { ariadne, large, hdplanner, ours };

interface Recorded extends Omit<Trace, 'path'> {
  maze: string;
  code: string;
  edits: unknown[];
  path: number[][];
  graphs: number[][]; // [nodes, edges, utility sum, moves, ...moves, ...beacons] of each graph
}

export function modelBytes(id: string): ArrayBuffer {
  return new Uint8Array(readFileSync(new URL(`../../public/models/${id}.onnx`, import.meta.url))).buffer;
}

/** The first index where two lists differ, so that a failure names the step. */
function firstDifference(ours: unknown[], theirs: unknown[]): string {
  for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
    const a = JSON.stringify(ours[i]);
    const b = JSON.stringify(theirs[i]);
    if (a !== b) return `step ${i}: got ${a}, Python ${b}`;
  }
  return 'same';
}

export function parity(shard: number): void {
  describe.each(ROBOTS)('%s', (id) => {
    let policy: Policy;
    beforeAll(async () => {
      policy = await loadPolicy(id, modelBytes(id));
    });

    const { races, extra } = FIXTURES[id];
    const mine = [...races, ...extra].filter((_, i) => i % SHARDS === shard) as Recorded[];

    it.each(mine)('$maze, $edits.length edits', async (python) => {
      const graphs: number[][] = [];
      const trace = await runRace(id, decode(python.code), python.edits as Edit[], {
        policy,
        onPlan: ({ graph }) => {
          let edges = 0;
          for (const edge of graph.adj) edges += edge;
          let utility = 0;
          for (let i = 0; i < graph.n; i++) utility += graph.utility[i]!;
          graphs.push([graph.n, edges, utility, graph.neighbours.length, ...graph.neighbours,
            ...('beacons' in graph ? (graph.beacons as number[]) : [])]);
        },
      });
      expect(firstDifference(graphs, python.graphs)).toBe('same');
      expect(firstDifference(trace.path, python.path)).toBe('same');
      const { maze: _maze, code: _code, edits: _edits, graphs: _graphs, ...expected } = python;
      expect(trace).toEqual(expected);
    }, 60_000);
  });
}
