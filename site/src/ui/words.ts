/** What the race screen says, in plain words. Every number comes from the race. */
import { CELL } from '../engine/grid';
import type { EditResult, RaceEnd, RobotState, Status } from '../engine/race';
import type { EditKind } from '../engine/world';

export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Whole per cent, rounded down: 100 only when nothing is left. */
export const percent = (share: number) => `${Math.floor(share * 100 + 1e-6)}%`;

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

export function editWords(kind: EditKind, result: EditResult, paused: boolean): string {
  if (result.ok) {
    // Where nobody has looked, nothing is claimed about what was there.
    if (result.unseen === 'all') return "Done. You'll see it when an explorer gets there.";
    if (result.unseen) return 'Done.';
    return kind === 'drop' ? 'Wall dropped.' : 'Wall smashed.';
  }
  switch (result.why) {
    case 'robot':
      return 'Too close to an explorer.';
    case 'cooldown':
      return paused ? 'Resume the race, then wait a moment.' : 'Wait a moment.';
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
