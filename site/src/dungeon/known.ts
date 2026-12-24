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

/** What someone has reported, and when each cell of it last changed. */
export interface Account {
  known: Known;
  seen: Uint32Array;
}

export const blankAccount = (): Account => ({ known: blankKnown(), seen: new Uint32Array(COLS * ROWS) });

/**
 * Takes a report, marking with `now` the cells that differ from the one before
 * and those being looked at now (`lit`), changed or not: a wall put back where
 * it was last seen is news too.
 */
export function hear(account: Account, report: Known, now: number, lit?: Uint8Array) {
  for (let i = 0; i < account.known.length; i++)
    if (account.known[i] !== report[i] || (lit?.[i] && report[i] !== UNKNOWN)) {
      account.known[i] = report[i]!;
      account.seen[i] = now;
    }
}

/**
 * What the chosen explorers know between them: for each cell the newest
 * observation wins. A cell changed by hand (`hand`) counts as one more
 * observation, but only of a cell one of them already knows.
 */
export function joinKnown(all: readonly Account[], mask: readonly number[], hand: Account, out: Known = blankKnown()): Known {
  for (let i = 0; i < out.length; i++) {
    let value = UNKNOWN;
    let newest = -1;
    all.forEach((a, k) => {
      if (mask[k] && a.known[i] !== UNKNOWN && a.seen[i]! > newest) [value, newest] = [a.known[i]!, a.seen[i]!];
    });
    out[i] = value !== UNKNOWN && hand.known[i] !== UNKNOWN && hand.seen[i]! > newest ? hand.known[i]! : value;
  }
  return out;
}
