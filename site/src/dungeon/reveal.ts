/**
 * What has been discovered, in two forms: `cells` says which stones stand at all,
 * and `soft` is the smooth mask that fades light out at the edge of the known.
 */
import * as THREE from 'three';
import { CELL, COLS, ROWS, toPixels, type Maze } from '../engine/grid';
import { computeLit, LIT_H, LIT_W } from '../scene/lights';
import { inside } from './layout';

export interface Reveal {
  cells: Uint8Array; // per cell, 1 = shown
  cellTexture: THREE.DataTexture;
  softTexture: THREE.DataTexture;
}

/** `seen` is a LIT_W x LIT_H map of texels the explorers have lit; null shows everything. */
export function createReveal(maze: Maze, seen: Uint8Array | null): Reveal {
  const open = new Uint8Array(COLS * ROWS);
  const cells = new Uint8Array(COLS * ROWS);
  const t = LIT_W / COLS;
  for (let i = 0; i < open.length; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    if (!maze.cells[i]) continue;
    let n = 0;
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) n += seen ? seen[(r * t + y) * LIT_W + c * t + x]! : 1;
    open[i] = n >= (t * t) / 3 ? 1 : 0;
  }
  for (let i = 0; i < cells.length; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    let shown = seen ? open[i]! : 1;
    for (let y = -1; y <= 1; y++)
      for (let x = -1; x <= 1; x++) if (inside(c + x, r + y) && open[(r + y) * COLS + c + x]) shown = 1;
    cells[i] = shown;
  }

  // Grow by a few texels to take in the wall stones, then blur to a soft shore.
  let soft = new Float32Array(LIT_W * LIT_H).fill(seen ? 0 : 1);
  if (seen)
    for (let i = 0; i < open.length; i++) {
      if (!cells[i]) continue;
      const c = i % COLS;
      const r = Math.floor(i / COLS);
      for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) soft[(r * t + y) * LIT_W + c * t + x] = 1;
    }
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(soft.length);
    for (let j = 0; j < LIT_H; j++)
      for (let i = 0; i < LIT_W; i++) {
        let sum = 0;
        for (let y = -1; y <= 1; y++)
          for (let x = -1; x <= 1; x++)
            sum += soft[Math.min(LIT_H - 1, Math.max(0, j + y)) * LIT_W + Math.min(LIT_W - 1, Math.max(0, i + x))]!;
        next[j * LIT_W + i] = sum / 9;
      }
    soft = next;
  }

  const bytes = Uint8Array.from(cells, (v) => v * 255);
  const cellTexture = new THREE.DataTexture(bytes, COLS, ROWS, THREE.RedFormat);
  cellTexture.needsUpdate = true;
  const softTexture = new THREE.DataTexture(Uint8Array.from(soft, (v) => v * 255), LIT_W, LIT_H, THREE.RedFormat);
  softTexture.magFilter = softTexture.minFilter = THREE.LinearFilter;
  softTexture.needsUpdate = true;
  return { cells, cellTexture, softTexture };
}

/** Everything lit along walks through these cells: the sensor's sight, added up. */
export function sightAlong(maze: Maze, points: { x: number; z: number }[]): Uint8Array {
  const pixels = toPixels(maze);
  const seen = new Uint8Array(LIT_W * LIT_H);
  const lit = new Uint8Array(LIT_W * LIT_H * 4);
  for (let k = 0; k < points.length; k += 4) {
    const four = points.slice(k, k + 4).map((p) => ({ x: (p.x + COLS / 2) * CELL, y: (p.z + ROWS / 2) * CELL }));
    computeLit(pixels, four, lit);
    for (let i = 0; i < seen.length; i++)
      for (let ch = 0; ch < four.length; ch++) if (lit[i * 4 + ch]! > 20) seen[i] = 1;
  }
  return seen;
}
