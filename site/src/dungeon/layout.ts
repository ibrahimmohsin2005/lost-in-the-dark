/**
 * Where everything in the dungeon stands, decided from the maze alone so the same
 * code always builds the same place. World units: one cell is 1, the board is
 * centred on the origin, x is the column and z the row.
 */
import { COLS, ROWS, type Maze } from '../engine/grid';

export const WALL_H = 1.15;
export const COURSES = 3;
export const CAP_H = 0.17;

/** North, east, south, west: the side of a wall cell that looks onto open floor. */
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export interface Block {
  x: number;
  y: number;
  z: number;
  /** Turn about the vertical, radians. */
  turn: number;
  size: [number, number, number];
  variant: number;
  tint: number;
  /** The wall cell this stone belongs to, which decides when it is revealed. */
  cell: number;
}

export interface Fixture {
  x: number;
  z: number;
  /** Faces this way, out of the wall. */
  nx: number;
  nz: number;
  cell: number;
}

export interface Prop {
  kind: 'barrel' | 'crate' | 'chest' | 'rocks';
  x: number;
  z: number;
  turn: number;
  scale: number;
  cell: number;
}

export interface Layout {
  blocks: Block[];
  caps: Block[];
  /** Wall faces that show: the dark mortar stands behind the stones of each. */
  faces: Fixture[];
  torches: Fixture[];
  banners: Fixture[];
  props: Prop[];
  pebbles: Prop[];
  bones: Prop[];
  chains: Fixture[];
  grates: Fixture[];
}

/** A repeatable stream of 0..1 values. */
export function stream(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

export function layout(maze: Maze): Layout {
  const free = (c: number, r: number) => inside(c, r) && maze.cells[r * COLS + c] === 1;
  const seed = maze.cells.reduce((h, v, i) => (Math.imul(h ^ (v * (i + 1)), 16777619) >>> 0), 2166136261);
  const random = stream(seed);
  const out: Layout = { blocks: [], caps: [], faces: [], torches: [], banners: [], props: [], pebbles: [], bones: [], chains: [], grates: [] };

  // ---- walls: stones laid along each straight run of face ----
  SIDES.forEach(([nx, nz], side) => {
    const horizontal = nz !== 0;
    const [outer, inner] = horizontal ? [ROWS, COLS] : [COLS, ROWS];
    for (let a = 0; a < outer; a++) {
      let start = -1;
      for (let b = 0; b <= inner; b++) {
        const c = horizontal ? b : a;
        const r = horizontal ? a : b;
        const face = b < inner && !free(c, r) && free(c + nx, r + nz);
        if (face) {
          if (start < 0) start = b;
          const x = c - COLS / 2 + 0.5 + nx * 0.5;
          const z = r - ROWS / 2 + 0.5 + nz * 0.5;
          out.faces.push({ x, z, nx, nz, cell: r * COLS + c });
          continue;
        }
        if (start < 0) continue;
        lay(side, a, start, b, nx, nz);
        start = -1;
      }
    }
  });

  function lay(side: number, a: number, from: number, to: number, nx: number, nz: number) {
    const horizontal = nz !== 0;
    const plane = (horizontal ? a - ROWS / 2 : a - COLS / 2) + 0.5 + (horizontal ? nz : nx) * 0.5;
    const origin = horizontal ? -COLS / 2 : -ROWS / 2;
    const turn = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][side]!;
    const cellAt = (along: number) => {
      const b = Math.min(to - 1, Math.max(from, Math.floor(along)));
      return horizontal ? a * COLS + b : b * COLS + a;
    };
    const place = (list: Block[], u0: number, u1: number, y: number, h: number, depth: number, proud: number) => {
      const length = u1 - u0;
      const along = origin + (u0 + u1) / 2;
      const across = plane + (horizontal ? nz : nx) * (proud - depth / 2);
      list.push({
        x: horizontal ? along : across,
        y,
        z: horizontal ? across : along,
        turn: turn + (random() - 0.5) * 0.035,
        size: [length - 0.022, h, depth],
        variant: Math.floor(random() * 4),
        tint: random(),
        cell: cellAt((u0 + u1) / 2),
      });
    };
    /** Cuts the run into stones of uneven length; no sliver at the end. */
    const course = (min: number, max: number, each: (u0: number, u1: number) => void) => {
      for (let u = from; u < to - 1e-6; ) {
        let next = u + min + random() * (max - min);
        if (to - next < min * 0.7) next = to;
        each(u, Math.min(to, next));
        u = next;
      }
    };
    const h = WALL_H / COURSES;
    for (let k = 0; k < COURSES; k++)
      course(0.42, 0.95, (u0, u1) => place(out.blocks, u0, u1, h * (k + 0.5), h - 0.018, 0.3, (random() - 0.6) * 0.045));
    course(0.6, 1.15, (u0, u1) => place(out.caps, u0, u1, WALL_H + CAP_H / 2 + (random() - 0.5) * 0.03, CAP_H, 0.46 + random() * 0.08, 0.055));
  }

  // ---- outward corners carry a squat pillar ----
  for (let i = 0; i < COLS * ROWS; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    if (free(c, r)) continue;
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      if (!free(c + dx, r) || !free(c, r + dz) || !free(c + dx, r + dz)) continue;
      const x = c - COLS / 2 + 0.5 + dx * 0.33;
      const z = r - ROWS / 2 + 0.5 + dz * 0.33;
      const h = WALL_H / COURSES;
      for (let k = 0; k < 4; k++)
        out.blocks.push({ x, y: h * (k + 0.5), z, turn: (random() - 0.5) * 0.08, size: [0.42, h - 0.02, 0.42], variant: Math.floor(random() * 4), tint: random(), cell: i });
      out.caps.push({ x, y: h * 4 + 0.08, z, turn: (random() - 0.5) * 0.06, size: [0.52, 0.16, 0.52], variant: 0, tint: random(), cell: i });
    }
  }

  // ---- shallow buttresses break up the long straight runs ----
  const along = (f: Fixture, k: number) => out.faces.some((o) => o.nx === f.nx && o.nz === f.nz && o.x === f.x + (f.nz ? k : 0) && o.z === f.z + (f.nx ? k : 0));
  const piers: Fixture[] = [];
  for (const f of out.faces) {
    if (!along(f, 1) || !along(f, -1)) continue;
    const at = f.nz ? f.x : f.z;
    if (Math.floor(at + 100) % 4 !== (f.nz > 0 || f.nx > 0 ? 1 : 3)) continue;
    piers.push(f);
    const h = WALL_H / COURSES;
    const turn = Math.atan2(f.nx, f.nz);
    for (let k = 0; k < COURSES; k++) {
      const depth = 0.34 - k * 0.04;
      out.blocks.push({ x: f.x + f.nx * (0.13 - depth / 2), y: h * (k + 0.5), z: f.z + f.nz * (0.13 - depth / 2), turn, size: [0.4 - k * 0.025, h - 0.015, depth], variant: Math.floor(random() * 4), tint: 0.55 + random() * 0.4, cell: f.cell });
    }
    out.caps.push({ x: f.x - f.nx * 0.07, y: WALL_H + 0.14, z: f.z - f.nz * 0.07, turn, size: [0.5, 0.3, 0.5], variant: 1, tint: 0.7 + random() * 0.3, cell: f.cell });
  }

  // ---- torches and banners on wall faces, well apart ----
  const shuffled = [...out.faces].map((f) => ({ f, k: random() })).sort((a, b) => a.k - b.k).map((v) => v.f);
  const clear = (list: Fixture[], f: Fixture, gap: number) => list.every((o) => Math.hypot(o.x - f.x, o.z - f.z) >= gap);
  // A face with wall either side of it, so nothing hangs off an end.
  const flat = (f: Fixture) => {
    const has = (dx: number, dz: number) => out.faces.some((o) => o.nx === f.nx && o.nz === f.nz && o.x === f.x + dx && o.z === f.z + dz);
    return has(f.nz ? 1 : 0, f.nx ? 1 : 0) && has(f.nz ? -1 : 0, f.nx ? -1 : 0);
  };
  for (const f of shuffled) if (flat(f) && clear(out.torches, f, 4.4) && clear(piers, f, 0.9)) out.torches.push(f);
  for (const f of shuffled)
    if (f.nz >= 0 && flat(f) && clear(out.torches, f, 2) && clear(piers, f, 0.9) && clear(out.banners, f, 7)) out.banners.push(f);

  // ---- floor clutter tucked into inward corners, where no explorer can stand ----
  const nooks: Prop[] = [];
  for (let i = 0; i < COLS * ROWS; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    if (!free(c, r)) continue;
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)
      if (!free(c + dx, r) && !free(c, r + dz))
        nooks.push({ kind: 'barrel', x: c - COLS / 2 + 0.5 + dx * 0.17, z: r - ROWS / 2 + 0.5 + dz * 0.17, turn: random() * 6.28, scale: 0.9 + random() * 0.2, cell: i });
  }
  const kinds = ['barrel', 'rocks', 'crate', 'barrel', 'chest', 'rocks'] as const;
  nooks.map((p) => ({ p, k: random() })).sort((a, b) => a.k - b.k).forEach(({ p }) => {
    if (out.props.every((o) => Math.hypot(o.x - p.x, o.z - p.z) > 2.6)) out.props.push({ ...p, kind: kinds[out.props.length % kinds.length]! });
  });
  for (const f of shuffled)
    if (flat(f) && clear(out.torches, f, 1.6) && clear(out.banners, f, 1.6) && clear(piers, f, 0.9) && clear(out.chains, f, 7)) out.chains.push(f);
  for (const f of shuffled)
    if (flat(f) && clear(out.grates, f, 8)) out.grates.push(f);
  for (const f of shuffled.slice().reverse()) {
    if (!out.bones.every((o) => Math.hypot(o.x - f.x, o.z - f.z) >= 5.5)) continue;
    const slide = random() - 0.5;
    out.bones.push({ kind: 'rocks', x: f.x + f.nx * 0.26 + (f.nz ? slide : 0), z: f.z + f.nz * 0.26 + (f.nx ? slide : 0), turn: random() * 6.28, scale: 0.85 + random() * 0.3, cell: f.cell });
  }
  for (const f of out.faces)
    for (let n = 0; n < 3; n++) {
      if (random() > 0.42) continue;
      const along = random() - 0.5;
      const off = 0.04 + random() * 0.2;
      out.pebbles.push({ kind: 'rocks', x: f.x + f.nx * off + (f.nz ? along : 0), z: f.z + f.nz * off + (f.nx ? along : 0), turn: random() * 6.28, scale: 0.3 + random() ** 2, cell: f.cell });
    }
  for (let i = 0; i < COLS * ROWS; i++) {
    if (!maze.cells[i] || random() > 0.3) continue;
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    for (let n = 0; n < 1 + random() * 3; n++)
      out.pebbles.push({ kind: 'rocks', x: c - COLS / 2 + 0.2 + random() * 0.6, z: r - ROWS / 2 + 0.2 + random() * 0.6, turn: random() * 6.28, scale: 0.25 + random() * 0.35, cell: i });
  }
  return out;
}
