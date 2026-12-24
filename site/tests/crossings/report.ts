/** Adds up the shards' counts and prints the table. */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { blankTally, ROBOTS, type Count, type Tally } from './drive';

const RESULTS = new URL('../../node_modules/.cache/crossings/', import.meta.url);

export default function setup() {
  rmSync(RESULTS, { recursive: true, force: true });
  return () => {
    if (!existsSync(RESULTS)) return;
    const total = blankTally();
    for (const file of readdirSync(RESULTS)) {
      const tally = JSON.parse(readFileSync(new URL(file, RESULTS), 'utf8')) as Tally;
      for (const id of ROBOTS) {
        for (const key of Object.keys(total.robots[id]!) as (keyof Count)[]) total.robots[id]![key] += tally.robots[id]![key];
      }
      total.edits.drop += tally.edits.drop;
      total.edits.smash += tally.edits.smash;
      total.burst += tally.burst;
    }
    console.table(total.robots);
    const sum = (key: keyof Count) => ROBOTS.reduce((n, id) => n + total.robots[id]![key], 0);
    console.log(`accepted edits: ${total.edits.drop} drops, ${total.edits.smash} smashes, ${total.burst} of them in bursts`);
    console.log(`explorer races: ${sum('races')}\ncrossings: ${sum('crossings')}`);
  };
}
