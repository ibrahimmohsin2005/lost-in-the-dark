/**
 * The rock the dungeon is cut from: great broken slabs, cut once over the whole
 * board without looking at any maze. Discovered rock and the unexplored cover
 * over everything else are the same slabs, so one runs into the other and the
 * cover says nothing about what lies under it.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import { isFloor, isWall, UNKNOWN, type Known } from './known';
import { chance, inside, stream, WALL_H, type Block, type Prop } from './layout';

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

export interface Solid {
  positions: Float32Array;
  normals: Float32Array;
  colours: Float32Array;
}

export interface Trim {
  /** The highest the rock may stand. */
  top: number;
  /** How far in from each side it starts: west, east, north, south. */
  inset: [number, number, number, number];
}

/** The solid shape of the pieces in one cell. */
function build(pieces: Piece[], trim: Trim): Solid {
  const positions: number[] = [];
  const colours: number[] = [];
  const DEEP = 0.5;
  for (const piece of pieces) {
    const s = SEEDS[piece.slab]!;
    const { top, inset } = trim;
    const c = piece.cell % COLS;
    const r = Math.floor(piece.cell / COLS);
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
      const k = tone * light;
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
  drop(positions, colours);
  const flat = new Float32Array(positions);
  return { positions: flat, normals: facets(flat), colours: new Float32Array(colours) };
}

/** One normal per triangle, so every face of broken stone reads as flat. */
function facets(p: Float32Array): Float32Array {
  const out = new Float32Array(p.length);
  for (let t = 0; t < p.length; t += 9) {
    const ax = p[t + 6]! - p[t + 3]!, ay = p[t + 7]! - p[t + 4]!, az = p[t + 8]! - p[t + 5]!;
    const bx = p[t]! - p[t + 3]!, by = p[t + 1]! - p[t + 4]!, bz = p[t + 2]! - p[t + 5]!;
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    const d = Math.hypot(x, y, z) || 1;
    for (let i = 0; i < 9; i += 3) {
      out[t + i] = x / d;
      out[t + i + 1] = y / d;
      out[t + i + 2] = z / d;
    }
  }
  return out;
}

let byCell: Piece[][] | undefined;
const solids = new Map<string, Solid>();

/** The rock standing in one cell, trimmed this way. Built once, then kept. */
export function cellRock(cell: number, trim: Trim): Solid {
  const key = `${cell}:${trim.top}:${trim.inset}`;
  let solid = solids.get(key);
  if (!solid) {
    if (!byCell) {
      byCell = Array.from({ length: COLS * ROWS }, () => [] as Piece[]);
      for (const piece of slabs()) byCell[piece.cell]!.push(piece);
    }
    solid = build(byCell[cell]!, trim);
    solids.set(key, solid);
  }
  return solid;
}

export interface RockPlan {
  /** Discovered rock, per cell. */
  rock: Map<number, Trim>;
  /** Cells the dim cover lies over. */
  cover: Set<number>;
  /** Per cell, how far to the nearest known cell and to the nearest known floor, packed in pairs. */
  field: Float32Array;
}

/** Where rock and cover lie, from what is known and nothing else. */
export function rockPlan(known: Known): RockPlan {
  const at = (cell: number) => [cell % COLS, Math.floor(cell / COLS)] as const;
  const shown = (c: number, r: number) => inside(c, r) && known[r * COLS + c] !== UNKNOWN;
  const around = (c: number, r: number) => [-1, 0, 1].some((y) => [-1, 0, 1].some((x) => isFloor(known, c + x, r + y)));
  const rock = new Map<number, Trim>();
  const cover = new Set<number>();
  const field = new Float32Array(COLS * ROWS * 2);
  for (let i = 0; i < COLS * ROWS; i++) {
    const [c, r] = at(i);
    let far = 9;
    let fromFloor = 4;
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++) if (shown(c + x, r + y)) far = Math.min(far, Math.hypot(x, y));
    for (let y = -3; y <= 3; y++)
      for (let x = -3; x <= 3; x++) if (isFloor(known, c + x, r + y)) fromFloor = Math.min(fromFloor, Math.hypot(x, y));
    field[i * 2] = far;
    field[i * 2 + 1] = fromFloor;
    if (isWall(known, c, r)) {
      const open = (dx: number, dz: number) => (isFloor(known, c + dx, r + dz) ? 0.24 : 0);
      // Beside a room it stays under the capstones, so the walls read.
      rock.set(i, { top: around(c, r) ? WALL_H + 0.04 : WALL_H + 0.5, inset: [open(-1, 0), open(1, 0), open(0, -1), open(0, 1)] });
    } else if (!shown(c, r) && far < 4 && !around(c, r)) cover.add(i);
  }
  return { rock, cover, field };
}

export const COVER: Trim = { top: WALL_H + 0.3, inset: [0, 0, 0, 0] };

/** Takes out slivers with no area: they have no facing, and light as white specks. */
function drop(positions: number[], colours: number[]) {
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
    kept++;
  }
  positions.length = colours.length = kept * 9;
}

export interface Ruin {
  x: number;
  z: number;
  cell: number;
}

export interface Ruins {
  placed: Ruin[];
  stones: Block[];
  drums: Block[];
  rubble: Prop[];
}

/** Fallen blocks, broken pillars and loose rubble lying on the rock, clear of every room. */
export function ruins(known: Known, previous?: Ruins): Ruins {
  const open = (c: number, r: number) => isFloor(known, c, r);
  const top = (x: number, z: number) => {
    let best = Infinity;
    let y = WALL_H;
    for (const s of SEEDS) {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < best) [best, y] = [d, s.y];
    }
    return y;
  };
  const bare = (cell: number) => {
    const c = cell % COLS;
    const r = Math.floor(cell / COLS);
    return isWall(known, c, r) && !open(c + 1, r) && !open(c - 1, r) && !open(c, r + 1) && !open(c, r - 1);
  };
  const out: Ruins = { placed: (previous?.placed ?? []).filter((p) => bare(p.cell)), stones: [], drums: [], rubble: [] };
  const spot = (cell: number) => {
    const random = chance(12, cell);
    const x = (cell % COLS) - COLS / 2 + 0.2 + random() * 0.6;
    const z = Math.floor(cell / COLS) - ROWS / 2 + 0.2 + random() * 0.6;
    const c = cell % COLS;
    const r = Math.floor(cell / COLS);
    const corner = open(c + 1, r + 1) || open(c - 1, r + 1) || open(c + 1, r - 1) || open(c - 1, r - 1);
    const y = corner ? Math.min(WALL_H + 0.02, top(x, z)) : top(x, z);
    return { random, x, y, z };
  };
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    if (!bare(cell)) continue;
    const { random, x, y, z } = spot(cell);
    if (random() < 0.24)
      for (let n = 0; n < 3; n++)
        out.rubble.push({ kind: 'rocks', x: x + (random() - 0.5) * 0.6, z: z + (random() - 0.5) * 0.6, turn: random() * 6.28, scale: 0.7 + random() * random() * 2.2, cell, y });
    if (chance(13, cell)() > 0.1 || out.placed.some((p) => Math.hypot(p.x - x, p.z - z) < 2.8)) continue;
    out.placed.push({ x, z, cell });
  }
  for (const { cell } of out.placed) {
    const { x, y, z } = spot(cell);
    const random = chance(14, cell);
    const turn = random() * 6.28;
    const stone = (dx: number, dy: number, dz: number, size: Block['size'], spin = 0, lean = 0) =>
      out.stones.push({ x: x + dx, y: y + dy, z: z + dz, turn: turn + spin, lean, size, variant: 0, tint: random(), cell });
    const drum = (dx: number, dy: number, dz: number, across: number, long: number, lean = 0) =>
      out.drums.push({ x: x + dx, y: y + dy, z: z + dz, turn, lean, size: [across, long, across], variant: 0, tint: random(), cell });
    const kind = Math.floor(random() * 3);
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
  return out;
}
