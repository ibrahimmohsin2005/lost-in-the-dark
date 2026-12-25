/**
 * The page's headline, chosen from the data. An explorer is named as ahead only
 * where the paired interval says the difference is clear and nothing marks it as
 * unsupported; otherwise they are level. Variants are left out. Under the strict
 * rule, nobody is ranked on smashed walls: there the unequal number of changes
 * met decides the figures (R36).
 */
import { conditionsOf, type Difference, type Pair, type Report, type Row } from './findingsData';

export const rankable = (rule: string, condition: string) => !(rule === 'strict' && (condition === 'smash' || condition === 'both'));

export const list = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** `x` minus `y` where that difference is clear, else 0; null where the file has no such pair. */
function between(pairs: readonly Pair[], x: string, y: string, what: 'explored' | 'distance'): number | null {
  const pair = pairs.find((p) => (p.a === x && p.b === y) || (p.a === y && p.b === x));
  const d: Difference | undefined = pair?.[what];
  if (!pair || !d || d.diff === null) return null;
  if (!d.clear || d.supported === false) return 0;
  return pair.a === x ? d.diff : -d.diff;
}

export interface Headline {
  title: string;
  /** About the length of the walk; empty where nothing can be said. */
  more: string;
}

export function headline(report: Report, rows: readonly Row[], rule = report.meta.mainRule, condition = 'drop'): Headline {
  const plain = (title: string) => ({ title, more: '' });
  const main = rows.filter((r) => !r.variant);
  const pairs = report.pairs[rule]?.[condition];
  const got = (r: Row) => conditionsOf(r.robot, rule)[condition];
  if (!rankable(rule, condition) || !main.every(got) || !main.length) return plain('How the explorers did, maze by maze');
  if (main.length === 1) return plain(`Only ${main[0]!.name} was measured, so there is nothing to compare it with`);

  /** The one with the best mean, those not clearly worse than it, and the rest. */
  const split = (what: 'explored' | 'distance', score: (r: Row) => number | null) => {
    if (main.some((r) => score(r) === null)) return null;
    const best = [...main].sort((a, b) => score(b)! - score(a)!)[0]!;
    const top = [best];
    const behind: Row[] = [];
    for (const r of main) {
      if (r === best) continue;
      const d = between(pairs ?? [], best.id, r.id, what);
      if (d === null) return null;
      // `score` rises with what is good; a walk is good when short.
      ((what === 'explored' ? d > 0 : d < 0) ? behind : top).push(r);
    }
    return { top: main.filter((r) => top.includes(r)).map((r) => r.name), behind: behind.map((r) => r.name) };
  };

  const when = condition === 'drop' ? 'When walls were dropped mid-race' : 'With the walls changed mid-race';
  const finished = split('explored', (r) => got(r)!.explored.share);
  if (!finished) return plain('How the explorers did, maze by maze');
  const { top, behind } = finished;
  const title = !behind.length
    ? `${when}, no explorer finished clearly more mazes than the others`
    : top.length === 1
      ? `${when}, ${top[0]} finished the most mazes, clearly more than the others`
      : `${when}, ${list(top)} finished the most mazes, ${top.length === 2 ? 'level with each other' : 'with no clear gap to the best'}; ${list(behind)} finished clearly fewer`;

  const walk = split('distance', (r) => (got(r)!.distance.mean === null ? null : -got(r)!.distance.mean!));
  if (!walk) return plain(title);
  const turn = walk.top.some((name) => behind.includes(name)) ? 'But on' : 'On';
  const more = !walk.behind.length
    ? 'On the mazes they all finished, their walks were level: no clear difference in length.'
    : walk.top.length === 1
      ? `${turn} the mazes they all finished, ${walk.top[0]} walked the shortest routes.`
      : `${turn} the mazes they all finished, ${list(walk.top)} walked the shortest routes, level with each other.`;
  return { title, more };
}
