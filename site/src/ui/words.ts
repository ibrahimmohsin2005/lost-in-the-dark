/** What the race screen says, in plain words. Every number comes from the race. */
import { CELL } from '../engine/grid';
import type { EditResult, RaceEnd, RobotState, Status } from '../engine/race';
import type { EditKind } from '../engine/world';

export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Whole per cent, rounded down: 100 only when nothing is left. */
export const percent = (share: number) => `${Math.floor(share * 100 + 1e-6)}%`;

/** To one decimal, rounded down, for figures set side by side. */
export const tenths = (share: number) => (share >= 1 ? '100%' : `${(Math.floor(share * 1000 + 1e-6) / 10).toFixed(1)}%`);

export const squares = (px: number) => {
  const n = Math.round(px / CELL);
  return `${n} ${n === 1 ? 'square' : 'squares'}`;
};

const ENDS: Record<RaceEnd, string> = {
  explored: 'Explored the maze',
  limit: 'Ran out of moves',
  stuck: 'Stuck, going back and forth',
  trapped: 'Trapped behind walls',
  stopped: 'Gave up: saw nowhere new to go',
  error: 'Stopped working',
};

/** What an explorer is doing now, and whether that is bad news. */
export function doing(name: string, status: Status, end: RaceEnd | null, waiting?: RobotState['waiting']): { words: string; alarm: boolean } {
  if (end === 'error') return { words: `${name} stopped working`, alarm: true };
  if (end) return { words: ENDS[end], alarm: end === 'stuck' || end === 'trapped' };
  if (status === 'trapped' && waiting === 'stopped') return { words: 'Sees nowhere new to go', alarm: false };
  if (status === 'trapped') return { words: 'TRAPPED: no way on', alarm: true };
  if (status === 'stuck') return { words: 'STUCK: going back and forth', alarm: true };
  return { words: 'Exploring', alarm: false };
}

/** How it finished, for the result; no end means the race was called off first. */
export const ending = (end: RaceEnd | null) => (end ? ENDS[end] : 'Still exploring when the race ended');

export function editWords(kind: EditKind, result: EditResult): string {
  if (result.ok) {
    // Where nobody has looked, nothing is claimed about what was there.
    if (result.announced) return 'Wall smashed. The explorers know.';
    if (result.unseen === 'all') return "Done. The explorers won't know until they see it.";
    if (result.unseen) return 'Done.';
    return kind === 'drop' ? 'Wall dropped.' : 'Wall smashed.';
  }
  switch (result.why) {
    case 'robot':
      return 'Too close to an explorer.';
    case 'border':
      return "The outer wall can't be changed.";
    case 'nothing':
      return kind === 'drop' ? 'That is already wall.' : 'There is no wall there.';
    case 'over':
      return 'The race is over.';
  }
}

export const TRAPPED_WAIT = 15_000; // ms of race time

/**
 * R25: once every explorer still in the race is trapped, and nothing changes for
 * 15 s of race time, the race ends. Returns the ms left, or null when the
 * countdown is not running.
 */
export function createCountdown() {
  let since: number | null = null;
  return {
    left(t: number, robots: readonly { status: Status }[]): number | null {
      const racing = robots.filter((r) => r.status !== 'done');
      if (!racing.length || racing.some((r) => r.status !== 'trapped')) return (since = null);
      since ??= t;
      return Math.max(0, TRAPPED_WAIT - (t - since));
    },
    /** A wall changed: the wait starts again. */
    restart() {
      since = null;
    },
  };
}

/** What wins, shown as a race starts: the engine's ranking in plain words. */
export const GOAL = 'Whoever maps the whole maze with the least walking wins';

/**
 * The result's title, from the ranking. A winner is named only for an explorer
 * that mapped the maze, and "the least walking" only when nobody still going had
 * walked less.
 */
export function verdict(ranked: readonly { name: string; end: RaceEnd | null; distance: number }[]): string {
  const [first, second] = ranked.filter((r) => r.end === 'explored');
  const going = ranked.filter((r) => !r.end);
  if (!first) return going.length ? 'Race ended early: nobody had mapped the whole maze' : 'Nobody mapped the whole maze';
  if (second && second.distance === first.distance) return `${first.name} and ${second.name} tie: the same walking`;
  if (going.some((r) => r.distance < first.distance)) return `${first.name} mapped it; the race ended before the others finished`;
  return `${first.name} mapped it with the least walking`;
}
