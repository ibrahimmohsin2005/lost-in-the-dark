/**
 * Where everything in the dungeon stands, decided from what is known and nothing
 * else. Every chance is drawn from the position it applies to, so finding more of
 * the maze does not reshuffle what already stands, and two mazes that differ only
 * in unknown cells build the same place. World units: one cell is 1, the board is
 * centred on the origin, x is the column and z the row.
 */
import { COLS, ROWS } from '../engine/grid';
import { FLOOR, inside, isFloor, isWall, type Known } from './known';

export { inside };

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
  /** Then tipped about its own front-to-back axis: arch stones, fallen blocks. */
  lean?: number;
  /** Seen from every side, so it keeps its far face. */
  solid?: boolean;
  /** A second cell that must be known too: an arch needs both its jambs. */
  needs?: number;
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
  /** Height it lies at, when not the floor. */
  y?: number;
}

/** A stone arch over a gap `width` cells wide whose west end is cell (c, r). */
export interface Arch {
  c: number;
  r: number;
  width: number;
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
  arches: Arch[];
  /** Stone coffins, candle stubs, and a shield and sword left leaning. */
  tombs: Prop[];
  candles: Prop[];
  arms: Prop[];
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

/** A repeatable stream of its own for each thing that stands somewhere. */
export function chance(...at: number[]) {
  let h = 2166136261;
  for (const v of at) h = Math.imul(h ^ (Math.round(v * 8) + 7919), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  const next = stream(h ^ (h >>> 13));
  next();
  next();
  return next;
}

/** The floor cell a wall face looks onto: what hangs there appears when that floor is found. */
export const front = (f: Fixture) => Math.floor(f.z + f.nz * 0.5 + ROWS / 2) * COLS + Math.floor(f.x + f.nx * 0.5 + COLS / 2);

export function layout(known: Known, previous?: Layout): Layout {
  const free = (c: number, r: number) => isFloor(known, c, r);
  const solid = (c: number, r: number) => isWall(known, c, r);
  const out: Layout = { blocks: [], caps: [], faces: [], torches: [], banners: [], props: [], pebbles: [], bones: [], chains: [], grates: [], arches: [], tombs: [], candles: [], arms: [] };
  const faceKey = (x: number, z: number, nx: number, nz: number) => `${x},${z},${nx},${nz}`;
  const faceAt = new Set<string>();
  const sideOf = (f: Fixture) => SIDES.findIndex(([x, z]) => x === f.nx && z === f.nz);

  // ---- walls: stones laid along each straight run of face ----
  SIDES.forEach(([nx, nz], side) => {
    const horizontal = nz !== 0;
    const [outer, inner] = horizontal ? [ROWS, COLS] : [COLS, ROWS];
    for (let a = 0; a < outer; a++) {
      let start = -1;
      for (let b = 0; b <= inner; b++) {
        const c = horizontal ? b : a;
        const r = horizontal ? a : b;
        const face = b < inner && solid(c, r) && free(c + nx, r + nz);
        if (face) {
          if (start < 0) start = b;
          const x = c - COLS / 2 + 0.5 + nx * 0.5;
          const z = r - ROWS / 2 + 0.5 + nz * 0.5;
          out.faces.push({ x, z, nx, nz, cell: r * COLS + c });
          faceAt.add(faceKey(x, z, nx, nz));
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
      return horizontal ? (a + nz) * COLS + b : b * COLS + a + nx;
    };
    /**
     * Cuts the run into stones of uneven length. The joints belong to the whole
     * line, so a run that grows keeps the stones it had; no sliver at either end.
     */
    const course = (k: number, min: number, max: number, each: (u0: number, u1: number, random: () => number) => void) => {
      const cuts = chance(1, side, a, k);
      const joints = [from];
      for (let u = 0; u < to; ) {
        u += min + cuts() * (max - min);
        if (u - from >= min * 0.5 && to - u >= min * 0.7) joints.push(u);
      }
      joints.push(to);
      for (let i = 0; i + 1 < joints.length; i++) each(joints[i]!, joints[i + 1]!, chance(2, side, a, k, joints[i]!));
    };
    const place = (list: Block[], u0: number, u1: number, y: number, h: number, depth: number, proud: number, random: () => number) => {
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
    const h = WALL_H / COURSES;
    for (let k = 0; k < COURSES; k++)
      course(k, 0.42, 0.95, (u0, u1, random) => place(out.blocks, u0, u1, h * (k + 0.5), h - 0.018, 0.3, (random() - 0.6) * 0.045, random));
    course(COURSES, 0.6, 1.15, (u0, u1, random) =>
      place(out.caps, u0, u1, WALL_H + CAP_H / 2 + (random() - 0.5) * 0.03, CAP_H, 0.46 + random() * 0.08, 0.055, random),
    );
  }

  // ---- outward corners carry a squat pillar ----
  for (let i = 0; i < COLS * ROWS; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    if (!solid(c, r)) continue;
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      if (!free(c + dx, r) || !free(c, r + dz) || !free(c + dx, r + dz)) continue;
      const random = chance(3, i, dx, dz);
      const x = c - COLS / 2 + 0.5 + dx * 0.33;
      const z = r - ROWS / 2 + 0.5 + dz * 0.33;
      const h = WALL_H / COURSES;
      const cell = (r + dz) * COLS + c + dx;
      for (let k = 0; k < 4; k++)
        out.blocks.push({ x, y: h * (k + 0.5), z, turn: (random() - 0.5) * 0.08, size: [0.42, h - 0.02, 0.42], solid: true, variant: Math.floor(random() * 4), tint: random(), cell });
      out.caps.push({ x, y: h * 4 + 0.08, z, turn: (random() - 0.5) * 0.06, size: [0.52, 0.16, 0.52], variant: 0, tint: random(), cell });
    }
  }

  // ---- what stood before and still has its wall stays where it was ----
  const clear = (list: readonly { x: number; z: number }[], f: { x: number; z: number }, gap: number) => list.every((o) => Math.hypot(o.x - f.x, o.z - f.z) >= gap);
  const keep = (list: Fixture[] | undefined) => (list ?? []).filter((f) => faceAt.has(faceKey(f.x, f.z, f.nx, f.nz)));
  /** A prop backs onto a face a little way behind it. */
  const backed = (list: Prop[] | undefined, off: number) =>
    (list ?? []).filter((p) => {
      const nx = Math.round(Math.sin(p.turn));
      const nz = Math.round(Math.cos(p.turn));
      return faceAt.has(faceKey(p.x - nx * off, p.z - nz * off, nx, nz));
    });
  out.torches = keep(previous?.torches);
  out.banners = keep(previous?.banners);
  out.chains = keep(previous?.chains);
  out.grates = keep(previous?.grates);
  out.tombs = backed(previous?.tombs, 0.21);
  out.arms = backed(previous?.arms, 0.1);
  out.candles = backed(previous?.candles, 0.15);
  const used: { x: number; z: number }[] = [...out.tombs, ...out.arms, ...out.candles];

  // ---- shallow buttresses break up the long straight runs ----
  const along = (f: Fixture, k: number) => faceAt.has(faceKey(f.x + (f.nz ? k : 0), f.z + (f.nx ? k : 0), f.nx, f.nz));
  const piers: Fixture[] = [];
  for (const f of out.faces) {
    if (!along(f, 1) || !along(f, -1)) continue;
    const at = f.nz ? f.x : f.z;
    if (Math.floor(at + 100) % 4 !== (f.nz > 0 || f.nx > 0 ? 1 : 3)) continue;
    if (!clear(out.torches, f, 0.9) || !clear(out.banners, f, 0.9) || !clear(out.chains, f, 0.9) || !clear(used, f, 1.1)) continue;
    piers.push(f);
    const random = chance(4, sideOf(f), f.x, f.z);
    const h = WALL_H / COURSES;
    const turn = Math.atan2(f.nx, f.nz);
    const cell = front(f);
    for (let k = 0; k < COURSES; k++) {
      const depth = 0.34 - k * 0.04;
      out.blocks.push({ x: f.x + f.nx * (0.13 - depth / 2), y: h * (k + 0.5), z: f.z + f.nz * (0.13 - depth / 2), turn, size: [0.4 - k * 0.025, h - 0.015, depth], variant: Math.floor(random() * 4), tint: 0.55 + random() * 0.4, cell });
    }
    out.caps.push({ x: f.x - f.nx * 0.07, y: WALL_H + 0.14, z: f.z - f.nz * 0.07, turn, size: [0.5, 0.3, 0.5], variant: 1, tint: 0.7 + random() * 0.3, cell });
  }

  // ---- arches over the mouths of narrow passages ----
  /** Where a run of floor in row r is exactly this wide, walled at both ends. */
  const gap = (c: number, r: number, width: number) => {
    if (!solid(c - 1, r) || !solid(c + width, r)) return false;
    for (let i = 0; i < width; i++) if (!free(c + i, r)) return false;
    return true;
  };
  /** Both sides fall away into wider floor. */
  const widens = (c: number, r: number, width: number) =>
    !gap(c, r, width) && Array.from({ length: width }, (_, i) => i).every((i) => free(c + i, r)) && (free(c - 1, r) || free(c + width, r));
  const mouth = (c: number, r: number, width: number) =>
    gap(c, r, width) && ((widens(c, r - 1, width) && gap(c, r + 1, width)) || (widens(c, r + 1, width) && gap(c, r - 1, width)));
  out.arches = (previous?.arches ?? []).filter((a) => mouth(a.c, a.r, a.width));
  for (let r = 1; r < ROWS - 1; r++)
    for (let c = 1; c < COLS - 1; c++)
      for (const width of [2, 3]) {
        if (!mouth(c, r, width) || out.arches.some((a) => Math.hypot(a.c - c, a.r - r) < 5)) continue;
        out.arches.push({ c, r, width });
      }
  for (const { c, r, width } of out.arches) {
    const random = chance(5, c, r);
    const z = r - ROWS / 2 + 0.5;
    const west = c - COLS / 2;
    const east = west + width;
    const left = r * COLS + c - 1;
    const right = r * COLS + c + width;
    const put = (x: number, y: number, size: Block['size'], cell: number, lean = 0) =>
      out.blocks.push({ x, y, z, turn: (random() - 0.5) * 0.03, lean, needs: cell === left ? right : left, solid: true, size, variant: 0, tint: 0.45 + random() * 0.55, cell });
    const course = 0.37;
    for (const [x, inward, cell] of [[west, 1, left], [east, -1, right]] as const) {
      for (let k = 0; k < 4; k++) put(x + inward * 0.03, course * (k + 0.5), [0.3 - (k % 2) * 0.03, course - 0.02, 0.4], cell);
      put(x + inward * 0.05, course * 4 + 0.07, [0.4, 0.14, 0.5], cell);
    }
    // Wedge stones along half an ellipse, springing from the two jambs.
    const spring = course * 4 + 0.13;
    const a = width / 2 - 0.02;
    const b = 0.34 + width * 0.12;
    const count = width * 4 + 1;
    for (let k = 0; k < count; k++) {
      const t = (Math.PI * (k + 0.5)) / count;
      const x = (west + east) / 2 - a * Math.cos(t);
      const lean = Math.atan2(b * Math.cos(t), a * Math.sin(t));
      const step = (Math.PI / count) * Math.hypot(a * Math.sin(t), b * Math.cos(t));
      const key = k === (count - 1) / 2;
      put(x, spring + b * Math.sin(t) + (key ? 0.03 : 0), [step + 0.015, key ? 0.34 : 0.23, key ? 0.42 : 0.36], k < count / 2 ? left : right, lean);
    }
  }
  const underArch = (f: { x: number; z: number }) => out.arches.some((a) => Math.abs(f.z - (a.r - ROWS / 2 + 0.5)) < 1.2 && f.x > a.c - COLS / 2 - 1 && f.x < a.c - COLS / 2 + a.width + 1);
  out.torches = out.torches.filter((f) => !underArch(f));
  out.banners = out.banners.filter((f) => !underArch(f));

  // ---- torches and banners on wall faces, well apart ----
  /** The faces in an order each one keeps for good. */
  const shuffled = out.faces.map((f) => ({ f, k: chance(6, sideOf(f), f.x, f.z)() })).sort((a, b) => a.k - b.k).map((v) => v.f);
  // A face with wall either side of it, so nothing hangs off an end.
  const flat = (f: Fixture) => along(f, 1) && along(f, -1);
  for (const f of shuffled)
    if (flat(f) && !underArch(f) && clear(out.torches, f, 4.4) && clear(piers, f, 0.9) && clear(out.banners, f, 2) && clear(out.chains, f, 1.6) && clear(used, f, 1.5))
      out.torches.push(f);
  for (const f of shuffled)
    if (f.nz >= 0 && flat(f) && !underArch(f) && clear(out.torches, f, 2) && clear(piers, f, 0.9) && clear(out.banners, f, 7) && clear(out.chains, f, 1.6) && clear(used, f, 1.5))
      out.banners.push(f);

  // ---- floor clutter tucked into inward corners, where no explorer can stand ----
  const nooks: (Prop & { order: number })[] = [];
  for (let i = 0; i < COLS * ROWS; i++) {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    if (!free(c, r)) continue;
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)
      if (solid(c + dx, r) && solid(c, r + dz)) {
        const random = chance(7, i, dx, dz);
        nooks.push({ kind: 'barrel', x: c - COLS / 2 + 0.5 + dx * 0.17, z: r - ROWS / 2 + 0.5 + dz * 0.17, turn: random() * 6.28, scale: 0.9 + random() * 0.2, cell: i, order: random() });
      }
  }
  const kinds = ['barrel', 'rocks', 'crate', 'barrel', 'chest', 'rocks'] as const;
  out.props = (previous?.props ?? []).filter((p) => nooks.some((n) => n.x === p.x && n.z === p.z));
  for (const { order: _, ...p } of nooks.sort((a, b) => a.order - b.order))
    if (clear(out.props, p, 2.6)) out.props.push({ ...p, kind: kinds[Math.floor(chance(8, p.x, p.z)() * kinds.length)]! });
  for (const f of shuffled)
    if (flat(f) && clear(out.torches, f, 1.6) && clear(out.banners, f, 1.6) && clear(piers, f, 0.9) && clear(out.chains, f, 7) && clear(used, f, 1.5)) out.chains.push(f);
  for (const f of shuffled)
    if (flat(f) && !underArch(f) && clear(out.grates, f, 8)) out.grates.push(f);

  // ---- a few things that tell a story, flat against the wall ----
  const spare = shuffled.filter((f) => flat(f) && !underArch(f) && clear(out.torches, f, 1.5) && clear(out.banners, f, 1.5) && clear(out.chains, f, 1.5) && clear(piers, f, 1.1));
  const against = (f: Fixture, off: number): Prop => ({ kind: 'rocks', x: f.x + f.nx * off, z: f.z + f.nz * off, turn: Math.atan2(f.nx, f.nz), scale: 1, cell: front(f) });
  // As many of each as suits the floor found so far.
  const floors = known.reduce((n, v) => n + Number(v === FLOOR), 0);
  const take = (list: Prop[], per: number, most: number, off: number, gapOwn: number, facing: (f: Fixture) => boolean) => {
    for (const f of spare) {
      if (list.length >= Math.min(most, Math.ceil(floors / per))) break;
      if (!facing(f) || !clear(used, f, gapOwn) || !out.props.every((p) => Math.hypot(p.x - f.x, p.z - f.z) > 1)) continue;
      used.push(f);
      list.push(against(f, off));
    }
  };
  take(out.tombs, 75, 4, 0.21, 5, (f) => f.nz >= 0);
  take(out.arms, 60, 5, 0.1, 4, (f) => f.nz >= 0);
  take(out.candles, 38, 8, 0.15, 3.5, () => true);

  out.bones = (previous?.bones ?? []).filter((p) => free((p.cell % COLS), Math.floor(p.cell / COLS)));
  for (const f of shuffled.slice().reverse()) {
    if (!clear(out.bones, f, 5.5)) continue;
    const random = chance(9, sideOf(f), f.x, f.z);
    const slide = random() - 0.5;
    out.bones.push({ kind: 'rocks', x: f.x + f.nx * 0.26 + (f.nz ? slide : 0), z: f.z + f.nz * 0.26 + (f.nx ? slide : 0), turn: random() * 6.28, scale: 0.85 + random() * 0.3, cell: front(f) });
  }
  for (const f of out.faces) {
    const random = chance(10, sideOf(f), f.x, f.z);
    for (let n = 0; n < 3; n++) {
      if (random() > 0.42) continue;
      const slide = random() - 0.5;
      const off = 0.04 + random() * 0.2;
      out.pebbles.push({ kind: 'rocks', x: f.x + f.nx * off + (f.nz ? slide : 0), z: f.z + f.nz * off + (f.nx ? slide : 0), turn: random() * 6.28, scale: 0.3 + random() ** 2, cell: front(f) });
    }
  }
  for (let i = 0; i < COLS * ROWS; i++) {
    const random = chance(11, i);
    if (known[i] !== FLOOR || random() > 0.3) continue;
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    for (let n = 0; n < 1 + random() * 3; n++)
      out.pebbles.push({ kind: 'rocks', x: c - COLS / 2 + 0.2 + random() * 0.6, z: r - ROWS / 2 + 0.2 + random() * 0.6, turn: random() * 6.28, scale: 0.25 + random() * 0.35, cell: i });
  }
  return out;
}
