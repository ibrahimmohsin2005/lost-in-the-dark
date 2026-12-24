/**
 * What each robot's light reaches, without shadow maps: a line of sight test for
 * every texel in range, on a map of 4 px texels. One RGBA channel per robot.
 */
import { CELL, COLS, ROWS } from '../engine/grid';

const TEXEL = 4;
export const LIT_W = (COLS * CELL) / TEXEL;
export const LIT_H = (ROWS * CELL) / TEXEL;
const RANGE = 80; // px, the sensor's
const REACH = RANGE / TEXEL;
/** Four sight targets per texel, so the edge of a shadow is soft. */
const SAMPLES = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const;

const wall = new Uint8Array(LIT_W * LIT_H);
const open = new Float32Array(LIT_W * LIT_H); // one robot's light on open ground

/** Whether the straight line, in texels, crosses no wall (walks the grid cell by cell). */
function clear(x0: number, y0: number, x1: number, y1: number): boolean {
  let x = Math.floor(x0);
  let y = Math.floor(y0);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const sx = dx > 0 ? 1 : -1;
  const sy = dy > 0 ? 1 : -1;
  const stepX = Math.abs(1 / dx);
  const stepY = Math.abs(1 / dy);
  let nextX = (dx > 0 ? x + 1 - x0 : x0 - x) * stepX;
  let nextY = (dy > 0 ? y + 1 - y0 : y0 - y) * stepY;
  for (let n = Math.abs(Math.floor(x1) - x) + Math.abs(Math.floor(y1) - y); n > 0; n--) {
    if (nextX < nextY) {
      nextX += stepX;
      x += sx;
    } else {
      nextY += stepY;
      y += sy;
    }
    if (wall[y * LIT_W + x]) return false;
  }
  return true;
}

/** Full near the robot, nothing at the sensor's range. */
const falloff = (d: number) => {
  const v = 1 - (d / RANGE) ** 2;
  return v <= 0 ? 0 : v * (0.55 + 0.45 * v);
};

/**
 * `pixels` is the 640 x 480 map (1 = wall) and robots are in its pixels. Wall
 * texels next to lit ground take its light, so faces and top edges catch it.
 */
export function computeLit(
  pixels: Uint8Array,
  robots: readonly { x: number; y: number }[],
  out: Uint8Array = new Uint8Array(LIT_W * LIT_H * 4),
): Uint8Array {
  const width = LIT_W * TEXEL;
  for (let j = 0; j < LIT_H; j++)
    for (let i = 0; i < LIT_W; i++) wall[j * LIT_W + i] = pixels[(j * TEXEL + 2) * width + i * TEXEL + 2] === 1 ? 1 : 0;
  out.fill(0);

  robots.forEach(({ x, y }, channel) => {
    const rx = Math.min(LIT_W - 0.001, Math.max(0, x / TEXEL));
    const ry = Math.min(LIT_H - 0.001, Math.max(0, y / TEXEL));
    const i0 = Math.max(0, Math.floor(rx - REACH));
    const i1 = Math.min(LIT_W - 1, Math.ceil(rx + REACH));
    const j0 = Math.max(0, Math.floor(ry - REACH));
    const j1 = Math.min(LIT_H - 1, Math.ceil(ry + REACH));
    const distance = (i: number, j: number) => Math.hypot(i + 0.5 - rx, j + 0.5 - ry) * TEXEL;

    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * LIT_W + i;
        open[k] = 0;
        const d = distance(i, j);
        if (wall[k] || d >= RANGE) continue;
        let seen = 0;
        for (const [u, v] of SAMPLES) if (clear(rx, ry, i + u, j + v)) seen++;
        open[k] = (falloff(d) * seen) / SAMPLES.length;
      }

    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * LIT_W + i;
        let value = open[k]!;
        if (wall[k]) {
          if (distance(i, j) >= RANGE) continue;
          for (let v = Math.max(j0, j - 1); v <= Math.min(j1, j + 1); v++)
            for (let u = Math.max(i0, i - 1); u <= Math.min(i1, i + 1); u++) value = Math.max(value, open[v * LIT_W + u]!);
        }
        out[k * 4 + channel] = Math.ceil(value * 255);
      }
  });
  return out;
}
