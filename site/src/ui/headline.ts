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

  /**
   * The one with the best mean, those not clearly worse than it (`top`) and the
   * rest. Every sentence is checked against the pairs it speaks of, not only
   * against the best.
   */
  const split = (what: 'explored' | 'distance', score: (r: Row) => number | null) => {
    if (main.some((r) => score(r) === null)) return null;
    // Above zero where `x` is clearly better than `y`: a walk is good when short.
    const lead = (x: Row, y: Row) => (between(pairs ?? [], x.id, y.id, what) ?? 0) * (what === 'explored' ? 1 : -1);
    if (main.some((x, i) => main.slice(i + 1).some((y) => between(pairs ?? [], x.id, y.id, what) === null))) return null;
    const best = [...main].sort((a, b) => score(b)! - score(a)!)[0]!;
    const behind = main.filter((r) => r !== best && lead(best, r) > 0);
    const top = main.filter((r) => !behind.includes(r));
    const ahead = top.every((t) => behind.every((b) => score(t)! >= score(b)!));
    const names = (of: readonly Row[]) => of.map((r) => r.name);
    return {
      best: best.name,
      top: names(top),
      behind: names(behind),
      others: names(top.filter((r) => r !== best)),
      /** No pair anywhere is clear. */
      allLevel: main.every((x) => main.every((y) => x === y || lead(x, y) === 0)),
      /** No pair inside the top is clear, and none of them has a worse mean than one behind. */
      level: ahead && top.every((x) => top.every((y) => x === y || lead(x, y) === 0)),
      ahead,
      /** Each of the top is clearly better than each of those behind. */
      overAll: top.every((t) => behind.every((b) => lead(t, b) > 0)),
    };
  };

  const when = condition === 'drop' ? 'When walls were dropped mid-race' : 'With the walls changed mid-race';
  const finished = split('explored', (r) => got(r)!.explored.share);
  if (!finished) return plain('How the explorers did, maze by maze');
  const { best, top, behind } = finished;
  const together = top.length === 2 ? 'level with each other' : 'level with one another';
  const leaders = finished.level
    ? `${list(top)} finished the most mazes, ${together}`
    : finished.ahead
      ? `${list(top)} finished the most mazes, with no clear gap to the best`
      : `${best} finished the most mazes, with no clear lead over ${list(finished.others)}`;
  const title = !behind.length
    ? `${when}, no explorer finished clearly ${finished.allLevel ? 'more mazes than another' : 'fewer mazes than the best'}`
    : top.length === 1
      ? `${when}, ${best} finished the most mazes, clearly more than the others`
      : `${when}, ${leaders}; ${list(behind)} finished clearly fewer${finished.overAll ? '' : ` than ${best}`}`;

  const walk = split('distance', (r) => (got(r)!.distance.mean === null ? null : -got(r)!.distance.mean!));
  if (!walk) return plain(title);
  const turn = walk.top.some((name) => behind.includes(name)) ? 'But on' : 'On';
  const shortest = `${turn} the mazes they all finished, `;
  const more = !walk.behind.length
    ? `On the mazes they all finished, ${walk.allLevel ? 'their walks were level: no clear difference in length' : 'no explorer walked clearly further than the shortest'}.`
    : walk.top.length === 1
      ? `${shortest}${walk.best} walked the shortest routes.`
      : walk.level
        ? `${shortest}${list(walk.top)} walked the shortest routes, ${walk.top.length === 2 ? 'level with each other' : 'level with one another'}.`
        : `${shortest}${walk.best} walked the shortest routes, with no clear lead over ${list(walk.others)}.`;
  return { title, more };
}

/**
 * Why Large-Scale leaves so many mazes unfinished when walls drop, offered only
 * where the pairs and counts bear it out: it finished clearly fewer than
 * ARiADNE, giving up is most of its unfinished mazes, its minimum is the higher
 * one and, if the lowered setting was raced, that finished clearly more.
 */
export function likelyReason(report: Report, rows: readonly Row[]) {
  const rule = report.meta.mainRule;
  const large = rows.find((r) => r.id === 'large');
  const other = rows.find((r) => r.id === 'ariadne');
  const min = large?.robot.minUtility;
  const theirs = other?.robot.minUtility;
  if (!large || !other || typeof min !== 'number' || typeof theirs !== 'number' || min <= theirs) return null;
  const pairs = report.pairs[rule]?.drop ?? [];
  const got = conditionsOf(large.robot, rule).drop;
  if (!got || !(between(pairs, other.id, large.id, 'explored')! > 0)) return null;
  const unfinished = got.n - got.explored.count;
  const stopped = got.stopped.count;
  if (!(stopped * 2 > unfinished)) return null;
  const variant = rows.find((r) => r.variant && r.base === 'large' && (r.robot.minUtility ?? min) < min);
  if (variant && !(between(pairs, variant.id, large.id, 'explored')! > 0)) return null;
  return { large, other, min, theirs, stopped, unfinished, variant };
}
