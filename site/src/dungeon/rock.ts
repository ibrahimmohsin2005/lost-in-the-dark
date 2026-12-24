/**
 * The rock the dungeon is cut from: great broken slabs, cut once over the whole
 * board without looking at any maze. Discovered rock and the unexplored cover
 * over everything else are the same slabs, so one runs into the other and the
 * cover says nothing about what lies under it.
 */
import * as THREE from 'three';
import { COLS, ROWS, type Maze } from '../engine/grid';
import { inside, stream, WALL_H, type Block, type Prop } from './layout';

type Point = [number, number];

export interface Piece {
  /** Corners, round the piece, in world x and z. */
  points: Point[];
  /** Whether the edge from each corner to the next is a crack between slabs. */
  cracks: boolean[];
  cell: number;
  slab: number;
}

interface Slab {
  x: number;
  z: number;
  /** Height of its top, and its slope. */
  y: number;
  dx: number;
  dz: number;
  tint: number;
  /** How far its broken edges slope back. */
  bevel: number;
}

const SPACING = 1.45;
const ACROSS = Math.ceil(COLS / SPACING) + 2;
const DOWN = Math.ceil(ROWS / SPACING) + 2;

/** Broad ledges: the rock stands in steps, with a few deep breaks. */
const grid: number[][] = [];
const SEEDS: Slab[] = (() => {
  const random = stream(8128);
  const out: Slab[] = [];
  for (let j = 0; j < DOWN; j++)
    for (let i = 0; i < ACROSS; i++) {
      const x = -COLS / 2 + (i - 0.5 + 0.1 + random() * 0.8) * SPACING;
      const z = -ROWS / 2 + (j - 0.5 + 0.1 + random() * 0.8) * SPACING;
      const swell = Math.sin(x * 0.42 + 1.3) * Math.sin(z * 0.37) + 0.6 * Math.sin(x * 0.19 - z * 0.23);
      const step = swell > 0.55 ? 0.46 : swell > -0.1 ? 0.2 : -0.06;
      const broken = random() < 0.09;
      const slab = {
        x,
        z,
        y: WALL_H + (broken ? -0.34 : step + random() * 0.14),
        dx: (random() - 0.5) * 0.3,
        dz: (random() - 0.5) * 0.3,
        tint: random(),
        bevel: 0.05 + random() * random() * 0.22,
      };
      // Some seeds are left out, so their neighbours spread into great slabs;
      // others come in pairs, which breaks the rock into small fragments.
      const fate = random();
      if (fate < 0.3 && (i + j) % 2) continue;
      grid[j * ACROSS + i] = [out.push(slab) - 1];
      if (fate > 0.76) grid[j * ACROSS + i]!.push(out.push({ ...slab, x: x + (random() - 0.5) * 0.9, z: z + (random() - 0.5) * 0.9, y: slab.y - 0.16, tint: random() }) - 1);
    }
  return out;
})();

/** The part of a polygon where ax + bz <= c; `crack` marks the edge the cut makes. */
function cut(points: Point[], cracks: boolean[], a: number, b: number, c: number, crack: boolean) {
  const out: Point[] = [];
  const kept: boolean[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const dp = a * p[0] + b * p[1] - c;
    const dq = a * q[0] + b * q[1] - c;
    const between = (): Point => {
      const t = dp / (dp - dq);
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    if (dp <= 0) {
      out.push(p);
      kept.push(cracks[i]!);
      if (dq > 0) {
        out.push(between());
        kept.push(crack);
      }
    } else if (dq <= 0) {
      out.push(between());
      kept.push(cracks[i]!);
    }
  }
  return [out, kept] as const;
}

let cached: Piece[] | undefined;

/** Every slab, cut at the cell lines so each piece can be revealed with its cell. */
export function slabs(): Piece[] {
  if (cached) return cached;
  cached = [];
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const x0 = (cell % COLS) - COLS / 2;
    const z0 = Math.floor(cell / COLS) - ROWS / 2;
    const i0 = Math.floor((x0 + COLS / 2) / SPACING + 0.5);
    const j0 = Math.floor((z0 + ROWS / 2) / SPACING + 0.5);
    const near: number[] = [];
    for (let j = j0 - 3; j <= j0 + 4; j++)
      for (let i = i0 - 3; i <= i0 + 4; i++) if (i >= 0 && j >= 0 && i < ACROSS && j < DOWN) near.push(...(grid[j * ACROSS + i] ?? []));
    for (const k of near) {
      const s = SEEDS[k]!;
      let points: Point[] = [[x0, z0], [x0 + 1, z0], [x0 + 1, z0 + 1], [x0, z0 + 1]];
      let cracks = [false, false, false, false];
      for (const other of near) {
        if (other === k || !points.length) continue;
        const o = SEEDS[other]!;
        const [p, c] = cut(points, cracks, o.x - s.x, o.z - s.z, (o.x * o.x - s.x * s.x + o.z * o.z - s.z * s.z) / 2, true);
        points = p;
        cracks = c;
      }
      if (points.length > 2) cached.push({ points, cracks, cell, slab: k });
    }
  }
  return cached;
}

/**
 * The solid shape of some of the pieces. `shape` says, per cell, how the rock is
 * trimmed there: the highest it may stand, and how far in from each side it starts
 * (west, east, north, south). `shade` is a brightness for each corner.
 */
export function rockGeometry(
  pieces: Piece[],
  shape: (cell: number) => { top: number; inset: [number, number, number, number] },
  shade: (x: number, z: number, cell: number) => number = () => 1,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const cells: number[] = [];
  const colours: number[] = [];
  const DEEP = 0.5;
  for (const piece of pieces) {
    const s = SEEDS[piece.slab]!;
    const { top, inset } = shape(piece.cell);
    const c = piece.cell % COLS;
    const r = Math.floor(piece.cell / COLS);
    const u = (c + 0.5) / COLS;
    const v = (r + 0.5) / ROWS;
    let [points, cracks] = [piece.points, piece.cracks];
    const [w, e, n, so] = inset;
    if (w) [points, cracks] = cut(points, cracks, -1, 0, -(c - COLS / 2 + w), false);
    if (e) [points, cracks] = cut(points, cracks, 1, 0, c - COLS / 2 + 1 - e, false);
    if (n) [points, cracks] = cut(points, cracks, 0, -1, -(r - ROWS / 2 + n), false);
    if (so) [points, cracks] = cut(points, cracks, 0, 1, r - ROWS / 2 + 1 - so, false);
    if (points.length < 3) continue;
    // Break the straight cracks: a jog in the middle of each, the same from whichever cell asks.
    const jagged: Point[] = [];
    const split: boolean[] = [];
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length]!;
      jagged.push(p);
      split.push(cracks[i]!);
      if (cracks[i] && Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.6) {
        jagged.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
        split.push(true);
      }
    });
    [points, cracks] = [jagged, split];
    const jog = ([x, z]: Point): Point => [x + 0.13 * Math.sin(x * 7.3 + z * 4.1), z + 0.13 * Math.sin(z * 6.7 - x * 5.3)];
    const height = (x: number, z: number) => Math.min(top, s.y + (x - s.x) * s.dx + (z - s.z) * s.dz);
    // Corners on a crack draw back toward the middle of their slab, leaving a chamfer.
    const onCrack = points.map((_, i) => cracks[i]! || cracks[(i + points.length - 1) % points.length]!);
    const base = points.map((p, i): Point => (onCrack[i] ? jog(p) : p));
    const lid = base.map(([x, z], i): [number, number, number] => {
      if (!onCrack[i]) return [x, height(x, z), z];
      const d = Math.hypot(s.x - x, s.z - z) || 1;
      const by = Math.min(s.bevel, d * 0.35);
      return [x + ((s.x - x) / d) * by, height(x, z), z + ((s.z - z) / d) * by];
    });
    const tone = 0.55 + s.tint * 0.85;
    const push = (p: readonly number[], light = 1) => {
      positions.push(p[0]!, p[1]!, p[2]!);
      cells.push(u, v);
      const k = tone * light * shade(p[0]!, p[2]!, piece.cell);
      colours.push(k, k * 0.96, k * 0.9);
    };
    // Corners run clockwise seen from above, so fans are wound backwards.
    for (let i = 1; i < lid.length - 1; i++) {
      push(lid[0]!);
      push(lid[i + 1]!);
      push(lid[i]!);
    }
    for (let i = 0; i < points.length; i++) {
      if (!cracks[i]) continue;
      const j = (i + 1) % points.length;
      const a = lid[i]!;
      const b = lid[j]!;
      const a0: [number, number, number] = [base[i]![0], a[1] - DEEP, base[i]![1]];
      const b0: [number, number, number] = [base[j]![0], b[1] - DEEP, base[j]![1]];
      push(a);
      push(b);
      push(b0, 0.35);
      push(a);
      push(b0, 0.35);
      push(a0, 0.35);
    }
  }
  drop(positions, cells, colours);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('aCell', new THREE.Float32BufferAttribute(cells, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  g.computeVertexNormals();
  return g;
}

/** Takes out slivers with no area: they have no facing, and light as white specks. */
function drop(positions: number[], cells: number[], colours: number[]) {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let kept = 0;
  for (let t = 0; t < positions.length / 9; t++) {
    a.fromArray(positions, t * 9);
    b.fromArray(positions, t * 9 + 3).sub(a);
    c.fromArray(positions, t * 9 + 6).sub(a);
    if (b.cross(c).lengthSq() < 1e-7) continue;
    for (let i = 0; i < 9; i++) {
      positions[kept * 9 + i] = positions[t * 9 + i]!;
      colours[kept * 9 + i] = colours[t * 9 + i]!;
    }
    for (let i = 0; i < 6; i++) cells[kept * 6 + i] = cells[t * 6 + i]!;
    kept++;
  }
  positions.length = colours.length = kept * 9;
  cells.length = kept * 6;
}

/** Fallen blocks, broken pillars and loose rubble lying on the rock, clear of every room. */
export function ruins(maze: Maze): { stones: Block[]; drums: Block[]; rubble: Prop[] } {
  const open = (c: number, r: number) => inside(c, r) && maze.cells[r * COLS + c] === 1;
  const random = stream(1307);
  const stones: Block[] = [];
  const rubble: Prop[] = [];
  const drums: Block[] = [];
  const top = (x: number, z: number) => {
    let best = Infinity;
    let y = WALL_H;
    for (const s of SEEDS) {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < best) [best, y] = [d, s.y];
    }
    return y;
  };
  const placed: Point[] = [];
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const c = cell % COLS;
    const r = Math.floor(cell / COLS);
    if (open(c, r) || open(c + 1, r) || open(c - 1, r) || open(c, r + 1) || open(c, r - 1)) continue;
    const x = c - COLS / 2 + 0.2 + random() * 0.6;
    const z = r - ROWS / 2 + 0.2 + random() * 0.6;
    const corner = open(c + 1, r + 1) || open(c - 1, r + 1) || open(c + 1, r - 1) || open(c - 1, r - 1);
    const y = corner ? Math.min(WALL_H + 0.02, top(x, z)) : top(x, z);
    if (random() < 0.24)
      for (let n = 0; n < 3; n++)
        rubble.push({ kind: 'rocks', x: x + (random() - 0.5) * 0.6, z: z + (random() - 0.5) * 0.6, turn: random() * 6.28, scale: 0.7 + random() * random() * 2.2, cell, y });
    if (random() > 0.1 || placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 2.8)) continue;
    placed.push([x, z]);
    const turn = random() * 6.28;
    const stone = (dx: number, dy: number, dz: number, size: Block['size'], spin = 0, lean = 0) =>
      stones.push({ x: x + dx, y: y + dy, z: z + dz, turn: turn + spin, lean, size, variant: 0, tint: random(), cell });
    const drum = (dx: number, dy: number, dz: number, across: number, long: number, lean = 0) =>
      drums.push({ x: x + dx, y: y + dy, z: z + dz, turn, lean, size: [across, long, across], variant: 0, tint: random(), cell });
    const kind = placed.length % 3;
    if (kind === 0) {
      // A broken pillar on its square footing.
      stone(0, 0.06, 0, [0.82, 0.16, 0.82]);
      const count = 1 + Math.floor(random() * 3);
      for (let k = 0; k < count; k++) drum((random() - 0.5) * 0.07, 0.29 + k * 0.3, (random() - 0.5) * 0.07, 0.56, 0.29);
    } else if (kind === 1) {
      // Dressed blocks tumbled where they fell.
      stone(0, 0.12, 0, [0.9, 0.32, 0.42], 0, 0.14);
      stone(0.36, 0.1, 0.42, [0.5, 0.3, 0.38], 1.1, -0.28);
      stone(-0.38, 0.08, -0.28, [0.36, 0.24, 0.32], 2.3, 0.35);
    } else {
      // A fallen column lying in pieces.
      for (let k = 0; k < 3; k++)
        drum(Math.cos(turn) * (k - 1) * 0.55, 0.18, -Math.sin(turn) * (k - 1) * 0.55, 0.44, 0.48, Math.PI / 2 + (random() - 0.5) * 0.15);
    }
  }
  return { stones, drums, rubble };
}
