import data from '../public/data/gallery.json';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { COLS, decode, ROWS, type GalleryMaze, type Maze } from '../src/engine/grid';
import { fitPose, glide, knownPoints } from '../src/dungeon/framing';
import { FLOOR, WALL, type Known } from '../src/dungeon/known';
import { layout } from '../src/dungeon/layout';
import { slabs } from '../src/dungeon/rock';
import { chamfered } from '../src/dungeon/stone';

const gallery = data as GalleryMaze[];
const mazes = [81, 101, 120].map((id) => decode(gallery.find((m) => m.id === id)!.code));
/** The whole maze, as if all of it had been found. */
const all = (m: Maze): Known => Uint8Array.from(m.cells, (v) => (v ? FLOOR : WALL));
const free = (m: Maze, c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && m.cells[r * COLS + c] === 1;

/** A patch of known cells round a maze's start. */
function patch(m: Maze, reach: number) {
  const cells = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < cells.length; i++)
    if (Math.abs((i % COLS) - m.start.c) <= reach && Math.abs(Math.floor(i / COLS) - m.start.r) <= reach) cells[i] = 1;
  return cells;
}

describe('framing', () => {
  const stands = [new THREE.Vector3(0, 0, 0)];

  it('reaches no further than what is known, so it cannot hint at the rest', () => {
    const cells = patch(mazes[2]!, 4);
    const known = new THREE.Box3();
    cells.forEach((v, i) => {
      if (!v) return;
      const x = (i % COLS) - COLS / 2;
      const z = Math.floor(i / COLS) - ROWS / 2;
      known.expandByPoint(new THREE.Vector3(x, 0, z)).expandByPoint(new THREE.Vector3(x + 1, 0, z + 1));
    });
    const framed = new THREE.Box3().setFromPoints(knownPoints(cells, [known.getCenter(new THREE.Vector3())]));
    expect(framed.min.x).toBeGreaterThanOrEqual(known.min.x - 3);
    expect(framed.max.x).toBeLessThanOrEqual(known.max.x + 3);
    expect(framed.min.z).toBeGreaterThanOrEqual(known.min.z - 3);
    expect(framed.max.z).toBeLessThanOrEqual(known.max.z + 3);
  });

  it('keeps every point inside the picture and pulls back as more is known', () => {
    const m = mazes[2]!;
    let last = 0;
    for (const reach of [3, 8, 14, 40]) {
      const points = knownPoints(patch(m, reach), stands);
      const pose = fitPose(points, 58, -4, 0.94, 26, 16 / 9);
      const camera = new THREE.PerspectiveCamera(26, 16 / 9, 1, 400);
      camera.position.copy(pose.position);
      camera.lookAt(pose.aim);
      camera.updateMatrixWorld();
      for (const p of points) {
        const s = p.clone().project(camera);
        expect(Math.max(Math.abs(s.x), Math.abs(s.y))).toBeLessThan(0.95);
      }
      const distance = pose.position.distanceTo(pose.aim);
      expect(distance).toBeGreaterThanOrEqual(last);
      last = distance;
    }
  });

  it('glides toward its goal without overshooting, at any frame rate', () => {
    const goal = new THREE.Vector3(10, 0, 0);
    const slow = new THREE.Vector3();
    const fast = new THREE.Vector3();
    let before = 0;
    for (let i = 0; i < 30; i++) {
      glide(slow, goal, 1 / 30);
      expect(slow.x).toBeGreaterThan(before);
      expect(slow.x).toBeLessThanOrEqual(10);
      before = slow.x;
    }
    for (let i = 0; i < 60; i++) glide(fast, goal, 1 / 60);
    expect(fast.x).toBeCloseTo(slow.x, 5);
    expect(slow.x).toBeGreaterThan(7);
  });
});

describe('dressing', () => {
  it('spans arches only over open floor, between two walls', () => {
    for (const m of mazes) {
      const { arches } = layout(all(m));
      expect(arches.length).toBeGreaterThan(0);
      for (const a of arches) {
        expect([2, 3]).toContain(a.width);
        for (let c = a.c; c < a.c + a.width; c++) expect(free(m, c, a.r)).toBe(true);
        expect(free(m, a.c - 1, a.r)).toBe(false);
        expect(free(m, a.c + a.width, a.r)).toBe(false);
      }
    }
  });

  it('keeps every floor prop against a wall, out of the explorers\u2019 way', () => {
    for (const m of mazes) {
      const plan = layout(all(m));
      for (const p of [...plan.props, ...plan.tombs, ...plan.candles, ...plan.arms, ...plan.bones]) {
        // An explorer's body stays at least half a cell from any wall.
        let gap = 9;
        for (let r = 0; r < ROWS; r++)
          for (let c = 0; c < COLS; c++)
            if (!free(m, c, r)) {
              const x = p.x + COLS / 2 - c;
              const z = p.z + ROWS / 2 - r;
              gap = Math.min(gap, Math.hypot(Math.max(-x, 0, x - 1), Math.max(-z, 0, z - 1)));
            }
        expect(gap).toBeLessThan(0.45);
      }
    }
  });

  it('lays out the same dungeon from the same maze', () => {
    expect(layout(all(mazes[0]!))).toEqual(layout(all(mazes[0]!)));
  });
});

describe('rock', () => {
  it('cuts slabs that cover every cell, without looking at any maze', () => {
    const all = slabs();
    expect(slabs.length).toBe(0);
    const area = new Float64Array(COLS * ROWS);
    for (const piece of all) {
      let sum = 0;
      for (let i = 0; i < piece.points.length; i++) {
        const [x0, z0] = piece.points[i]!;
        const [x1, z1] = piece.points[(i + 1) % piece.points.length]!;
        sum += x0 * z1 - x1 * z0;
      }
      area[piece.cell] = area[piece.cell]! + Math.abs(sum) / 2;
    }
    for (const a of area) expect(a).toBeCloseTo(1, 5);
  });
});

describe('stone', () => {
  it('is a light chamfered block with a plainer one for its shadow', () => {
    const { geometry, seen, shadow } = chamfered(1);
    expect(seen.count / 3).toBeLessThanOrEqual(30);
    expect(shadow.count / 3).toBeLessThanOrEqual(10);
    expect(seen.count + shadow.count).toBe(geometry.getAttribute('position').count);
    // Every face looks outward.
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    for (let i = 0; i < p.count; i += 3) {
      const mid = new THREE.Vector3();
      for (let k = 0; k < 3; k++) mid.add(new THREE.Vector3().fromBufferAttribute(p, i + k));
      expect(mid.dot(new THREE.Vector3().fromBufferAttribute(n, i))).toBeGreaterThan(0);
    }
  });
});
