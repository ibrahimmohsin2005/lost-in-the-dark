/**
 * The caller's side of discovery, for the preview and the scripted walk: what
 * each explorer's sensor has reached becomes what it knows. A live race feeds the
 * scene from each robot's own belief instead. Only this side reads the true maze.
 */
import { CELL, COLS, ROWS, toPixels, type Maze } from '../engine/grid';
import { blankKnown, FLOOR, inside, UNKNOWN, WALL, type Known } from '../dungeon/known';
import { computeLit, LIT_H, LIT_W } from '../scene/lights';

const TEXELS = LIT_W / COLS;

/** For each robot (maze pixels), the texels its light reaches now. */
export function look(maze: Maze, robots: readonly { x: number; y: number }[]): Uint8Array[] {
  const pixels = toPixels(maze);
  const lit = new Uint8Array(LIT_W * LIT_H * 4);
  const out: Uint8Array[] = [];
  for (let k = 0; k < robots.length; k += 4) {
    const four = robots.slice(k, k + 4);
    computeLit(pixels, four, lit);
    four.forEach((_, ch) => out.push(Uint8Array.from({ length: LIT_W * LIT_H }, (_, i) => Number(lit[i * 4 + ch]! > 20))));
  }
  return out;
}

/** The cells a set of lit texels shows: floor seen well enough, and whatever touches it. */
function shown(maze: Maze, seen: Uint8Array): Uint8Array {
  const open = new Uint8Array(COLS * ROWS);
  const out = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < open.length; i++) {
    if (!maze.cells[i]) continue;
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    let n = 0;
    for (let y = 0; y < TEXELS; y++) for (let x = 0; x < TEXELS; x++) n += seen[(r * TEXELS + y) * LIT_W + c * TEXELS + x]!;
    if (n < (TEXELS * TEXELS) / 3) continue;
    open[i] = 1;
  }
  for (let i = 0; i < out.length; i++)
    if (open[i])
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) {
          const c = (i % COLS) + x;
          const r = Math.floor(i / COLS) + y;
          if (inside(c, r)) out[r * COLS + c] = 1;
        }
  return out;
}

/**
 * Writes into `known` what `seen` shows. A cell already known takes a new value
 * only if it is lit `now`: elsewhere the explorer remembers what it saw.
 */
export function knownFromSeen(maze: Maze, seen: Uint8Array, known: Known, now: Uint8Array = seen): boolean {
  const ever = shown(maze, seen);
  const lit = now === seen ? ever : shown(maze, now);
  let grew = false;
  for (let i = 0; i < known.length; i++) {
    if (!ever[i] || (known[i] !== UNKNOWN && !lit[i])) continue;
    const value = maze.cells[i] ? FLOOR : WALL;
    if (known[i] !== value) {
      known[i] = value;
      grew = true;
    }
  }
  return grew;
}

export function createSense(count: number) {
  const seen = Array.from({ length: count }, () => new Uint8Array(LIT_W * LIT_H));
  const known = Array.from({ length: count }, blankKnown);
  return {
    known,
    /** Returns which explorers' knowledge changed. */
    look(maze: Maze, robots: readonly { x: number; y: number }[]): boolean[] {
      return look(maze, robots).map((now, k) => {
        const all = seen[k]!;
        for (let i = 0; i < all.length; i++) all[i]! |= now[i]!;
        return knownFromSeen(maze, all, known[k]!, now);
      });
    },
  };
}

export const atCell = (c: number, r: number) => ({ x: c * CELL, y: r * CELL });
