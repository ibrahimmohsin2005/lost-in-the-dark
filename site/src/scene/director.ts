/**
 * The director's choices: what to look at and when to change. No camera and no
 * scene here, only the rules.
 */
import { COLS } from '../engine/grid';
import type { RobotId } from '../engine/policy';
import { inside, UNKNOWN, type Known } from '../dungeon/known';

export type Shot = { kind: 'wide' } | { kind: 'explorer'; id: RobotId } | { kind: 'spot'; x: number; z: number };
export type News = { type: 'edit'; x: number; z: number } | { type: 'stuck'; id: RobotId };

/** Seconds between two cuts, at the least. */
export const MIN_CUT = 4;
/** How long a shot is kept when nothing happens. */
const HOLD: Record<Shot['kind'], number> = { wide: 9, explorer: 8, spot: 6 };
/** News older than this is no longer worth turning to. */
const STALE = 8;

export interface Watched {
  id: RobotId;
  /** How much it has discovered lately. */
  gain: number;
  done: boolean;
}

export function createDirector() {
  let shot: Shot = { kind: 'wide' };
  let since = 0;
  const news: { item: News; age: number }[] = [];
  return {
    get shot() {
      return shot;
    },
    /** The whole map again, at the audience's own asking. */
    widen() {
      if (shot.kind === 'wide') return;
      shot = { kind: 'wide' };
      since = 0;
    },
    note(item: News) {
      news.push({ item, age: 0 });
    },
    /** `busy` holds the picture: the audience is aiming at it. */
    step(dt: number, { busy, explorers }: { busy: boolean; explorers: readonly Watched[] }): Shot {
      since += dt;
      for (const n of news) n.age += dt;
      while (news.length && news[0]!.age > STALE) news.shift();
      if (busy || since < MIN_CUT - 1e-6) return shot;
      const latest = news.at(-1)?.item;
      const going = explorers.filter((e) => !e.done);
      const finished = shot.kind === 'explorer' && !going.some((e) => e.id === (shot as { id: RobotId }).id);
      let next: Shot | undefined;
      if (latest) next = latest.type === 'edit' ? { kind: 'spot', x: latest.x, z: latest.z } : { kind: 'explorer', id: latest.id };
      else if (since >= HOLD[shot.kind] || finished) {
        const busiest = [...going].sort((a, b) => b.gain - a.gain)[0];
        if (shot.kind === 'wide') next = busiest && { kind: 'explorer', id: busiest.id };
        else next = { kind: 'wide' };
      }
      if (!next) return shot;
      news.length = 0;
      since = 0;
      return (shot = next);
    },
  };
}

/**
 * Whether the camera must hold still: a moving picture makes the audience miss.
 * While a tool is over the maze, for a little after one is picked up, and after
 * one is used.
 */
export function holding(s: { now: number; tool: boolean; over: boolean; pickedAt: number; usedAt: number }): boolean {
  return (s.tool && (s.over || s.now - s.pickedAt < 6)) || s.now - s.usedAt < 4;
}

/** Whether any of the 2 x 2 block at (c, r) is discovered: the camera turns to nothing else. */
export function discovered(known: Known, c: number, r: number): boolean {
  return [[c, r], [c + 1, r], [c, r + 1], [c + 1, r + 1]].some(([x, y]) => inside(x!, y!) && known[y! * COLS + x!] !== UNKNOWN);
}
