/**
 * A scripted walk, not a live race: the four explorers start on one spot and head
 * for ground they have not seen, their knowledge growing as they go. One wall is
 * added and one taken away on the way. With `moving` off they just stand at the start.
 */
import { CELL, COLS, ROWS, type Maze } from '../engine/grid';
import { UNKNOWN } from '../dungeon/known';
import type { Dungeon } from '../scene/dungeon';
import type { Slot } from '../scene/fog';
import { createSense } from './sense';

export const ADD_AT = 7;
export const REMOVE_AT = 13;
const SPEED = 2.6 * CELL; // pixels a second
const SENSE_EVERY = 0.2;

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

export function createWalk(dungeon: Dungeon, original: Maze, moving = true) {
  const maze: Maze = { cells: original.cells.slice(), start: original.start };
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && maze.cells[r * COLS + c] === 1;
  /** Grid corners with all four cells round them free: room for an explorer. */
  const open = (i: number) => {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    return free(c, r) && free(c - 1, r) && free(c, r - 1) && free(c - 1, r - 1);
  };
  const corners = Array.from({ length: COLS * ROWS }, (_, i) => i).filter(open);
  const away = (i: number) => Math.hypot((i % COLS) - original.start.c - 0.5, Math.floor(i / COLS) - original.start.r - 0.5);
  const first = corners.reduce((a, b) => (away(b) < away(a) ? b : a));

  const point = (i: number) => ({ x: (i % COLS) * CELL, y: Math.floor(i / COLS) * CELL });
  const sense = createSense(4);
  const walkers = [0, 1, 2, 3].map((k) => ({ ...point(first), heading: [0, 1.6, 3.1, -1.6][k]!, path: [] as number[] }));

  /** A way to the nearest corner beside ground this explorer has not seen. */
  const plan = (k: number, from: number) => {
    const known = sense.known[k]!;
    const parent = new Map([[from, from]]);
    const queue = [from];
    const goals: number[] = [];
    // Each sets off preferring another direction, so they spread out.
    const order = [0, 1, 2, 3].map((d) => DIRS[(d + k) % 4]!);
    const unseen = (i: number) => {
      for (let y = -3; y <= 2; y++)
        for (let x = -3; x <= 2; x++) {
          const c = (i % COLS) + x;
          const r = Math.floor(i / COLS) + y;
          if (free(c, r) && known[r * COLS + c] === UNKNOWN) return true;
        }
      return false;
    };
    for (let head = 0; head < queue.length && goals.length <= k * 3; head++) {
      const i = queue[head]!;
      if (i !== from && unseen(i)) goals.push(i);
      for (const [dc, dr] of order) {
        const next = i + dr * COLS + dc;
        if (parent.has(next) || !open(next)) continue;
        parent.set(next, i);
        queue.push(next);
      }
    }
    let i = goals.at(-1) ?? queue[Math.floor(((k + 1) / 5) * (queue.length - 1))]!;
    const path: number[] = [];
    for (; i !== from; i = parent.get(i)!) path.push(i);
    return path.reverse();
  };

  const sensed = () => {
    const changed = sense.look(maze, walkers);
    changed.forEach((yes, k) => yes && dungeon.fog.setKnown(k as Slot, sense.known[k]!));
  };
  const pose = () => walkers.forEach((w, k) => dungeon.robots[k]!.setPose(w.x, w.y, w.heading));

  let clock = 0;
  let sinceSense = 0;
  const done = { added: false, removed: false };
  const events: { added?: [number, number]; removed?: [number, number] } = {};

  /** A floor cell a few cells ahead of an explorer that nobody is standing in. */
  const toAdd = () => {
    for (const w of walkers)
      for (const i of w.path.slice(3, 9)) {
        const c = i % COLS;
        const r = Math.floor(i / COLS);
        if (walkers.every((o) => Math.hypot(o.x / CELL - c - 0.5, o.y / CELL - r - 0.5) > 2)) return [c, r] as const;
      }
  };
  /** A wall with floor on both sides, the nearest to an explorer. */
  const toRemove = () => {
    let best: readonly [number, number] | undefined;
    let near = Infinity;
    for (let r = 1; r < ROWS - 1; r++)
      for (let c = 1; c < COLS - 1; c++) {
        if (free(c, r) || !((free(c - 1, r) && free(c + 1, r)) || (free(c, r - 1) && free(c, r + 1)))) continue;
        for (const w of walkers) {
          const d = Math.hypot(w.x / CELL - c - 0.5, w.y / CELL - r - 0.5);
          if (d < near && d > 1.5) [near, best] = [d, [c, r]];
        }
      }
    return best;
  };

  sensed();
  pose();

  return {
    events,
    get clock() {
      return clock;
    },
    update(dt: number) {
      const step = Math.min(dt, 0.05);
      clock += step;
      if (!moving) return;
      walkers.forEach((w, k) => {
        let left = SPEED * step * (1 - k * 0.06);
        while (left > 0) {
          if (!w.path.length || !open(w.path[0]!)) {
            const here = Math.round(w.y / CELL) * COLS + Math.round(w.x / CELL);
            w.path = plan(k, here);
            if (!w.path.length) break;
          }
          const goal = point(w.path[0]!);
          const d = Math.hypot(goal.x - w.x, goal.y - w.y);
          if (d > 1e-6) w.heading = Math.atan2(goal.y - w.y, goal.x - w.x);
          if (d <= left) {
            [w.x, w.y] = [goal.x, goal.y];
            w.path.shift();
            left -= d;
          } else {
            w.x += ((goal.x - w.x) / d) * left;
            w.y += ((goal.y - w.y) / d) * left;
            left = 0;
          }
        }
      });
      if (!done.added && clock >= ADD_AT) {
        const cell = toAdd();
        if (cell) {
          done.added = true;
          events.added = [...cell];
          maze.cells[cell[1] * COLS + cell[0]] = 0;
          for (const w of walkers) w.path = [];
          sinceSense = SENSE_EVERY;
        }
      }
      if (!done.removed && clock >= REMOVE_AT) {
        const cell = toRemove();
        if (cell) {
          done.removed = true;
          events.removed = [...cell];
          maze.cells[cell[1] * COLS + cell[0]] = 1;
          sinceSense = SENSE_EVERY;
        }
      }
      sinceSense += step;
      if (sinceSense >= SENSE_EVERY) {
        sinceSense = 0;
        sensed();
        for (const robot of dungeon.robots) robot.sweep();
      }
      pose();
    },
  };
}
