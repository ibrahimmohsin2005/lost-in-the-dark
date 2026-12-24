/**
 * What the caller knows of the maze, one value per cell. The scene is built from
 * this and nothing else, so it cannot show what has not been discovered.
 */
import { COLS, ROWS } from '../engine/grid';

export const UNKNOWN = 0;
export const FLOOR = 1;
export const WALL = 2;

/** COLS * ROWS values, row-major, each UNKNOWN, FLOOR or WALL. */
export type Known = Uint8Array;

export const blankKnown = (): Known => new Uint8Array(COLS * ROWS);

export const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS;
export const isFloor = (known: Known, c: number, r: number) => inside(c, r) && known[r * COLS + c] === FLOOR;
export const isWall = (known: Known, c: number, r: number) => inside(c, r) && known[r * COLS + c] === WALL;

/** What any of the chosen explorers knows; where they disagree a wall wins. */
export function unionKnown(all: readonly Known[], mask: readonly number[], out: Known = blankKnown()): Known {
  out.fill(UNKNOWN);
  all.forEach((known, k) => {
    if (!mask[k]) return;
    for (let i = 0; i < out.length; i++) if (known[i]! > out[i]!) out[i] = known[i]!;
  });
  return out;
}
