/**
 * The pixel map's codes and the two walks over it: the twin of line_offsets and
 * of the constants in lab/darklab/world.py. Everything is integer arithmetic.
 * A pixel (x, y) is at index y * width + x.
 *
 * Derived from sensor.py and env.py of ARiADNE, Copyright (c) 2023 MARMot Lab @
 * NUS-ME, MIT licence (see public/models/LICENSE-ariadne.txt).
 */
import { CELL, COLS, ROWS } from './grid';

export const WIDTH = COLS * CELL;
export const HEIGHT = ROWS * CELL;
export const UNKNOWN_PX = 0;
export const WALL_PX = 1;
export const FREE_PX = 255;
export const SENSOR_RANGE = 80;

/**
 * The pixels of the walk from (0, 0) to (dx, dy), both included, as x, y pairs.
 * One axis moves per step, so the walk back need not visit the same pixels.
 */
export function lineOffsets(dx: number, dy: number): Int32Array {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const sx = dx > 0 ? 1 : -1;
  const sy = dy > 0 ? 1 : -1;
  const out = new Int32Array(2 * (ax + ay + 1));
  let error = ax - ay;
  let x = 0;
  let y = 0;
  for (let i = 2; i < out.length; i += 2) {
    if (error > 0) {
      x += sx;
      error -= 2 * ay;
    } else {
      y += sy;
      error += 2 * ax;
    }
    out[i] = x;
    out[i + 1] = y;
  }
  return out;
}

/**
 * Whether every pixel of the walk a -> b, both ends included, is free (or is
 * `also`). Both ends must be inside.
 */
export function walkClear(
  map: Uint8Array, width: number, ax: number, ay: number, bx: number, by: number, also = FREE_PX,
): boolean {
  const w = Math.abs(bx - ax);
  const h = Math.abs(by - ay);
  const sx = bx > ax ? 1 : -1;
  const sy = by > ay ? width : -width;
  let at = ay * width + ax;
  let error = w - h;
  for (let left = w + h; ; left--) {
    if (map[at] !== FREE_PX && map[at] !== also) return false;
    if (left === 0) return true;
    if (error > 0) {
      at += sx;
      error -= 2 * h;
    } else {
      at += sy;
      error += 2 * w;
    }
  }
}
