/**
 * Torch and flame light, baked on the CPU into two textures: how much light
 * reaches each spot, and where it mostly comes from. Known walls block it. The
 * shaders then light stone with its normal maps without one GPU light per flame.
 * Each source's share is kept, so only what moved or changed is worked out again.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import { WALL, type Known } from './known';

export const PER_UNIT = 8;
export const MAP_X = COLS + 6;
export const MAP_Z = ROWS + 6;
const W = MAP_X * PER_UNIT;
const H = MAP_Z * PER_UNIT;
/** Textures are rewritten in squares 1 << TILE texels across. */
const TILE = 4;
const ACROSS = Math.ceil(W / (1 << TILE));

export interface Source {
  /** The same light from one bake to the next. */
  id: string;
  x: number;
  z: number;
  height: number;
  colour: THREE.Color;
  power: number;
  radius: number;
}

export interface LightMap {
  light: THREE.DataTexture; // rgb irradiance
  from: THREE.DataTexture; // x, z offset to the light and its height
  /** Where the walls are; drops the shares a change could touch. */
  setKnown(known: Known): void;
  /**
   * Brings the textures up to `sources`, working out at most `budget` shares and
   * rewriting at most `tiles` squares of the textures, and leaves the rest for
   * later calls. True once nothing is left to do.
   */
  bake(sources: readonly Source[], budget?: number, tiles?: number): boolean;
  /** Where a light stood when its share now in use was worked out. */
  stands(id: string): { x: number; z: number } | undefined;
  dispose(): void;
}

/** One light's share at power 1, over the texels it can reach. */
interface Share {
  key: string;
  x: number;
  y: number;
  i0: number;
  i1: number;
  j0: number;
  j1: number;
  values: Float32Array;
  stale: boolean;
}

interface Kept {
  share: Share;
  /** When the share was last worked out, so the longest waiting goes first. */
  made: number;
  /** What was last written into the textures. */
  shown: string;
  height: number;
  colour: [number, number, number];
  power: number;
}

export function createLightMap(): LightMap {
  const solid = new Uint8Array(W * H);
  const cells = new Uint8Array(COLS * ROWS);
  /** The same walls on the map's own grid of cells, which reaches past the board. */
  const walls = new Uint8Array(MAP_X * MAP_Z);
  const rgb = new Float32Array(W * H * 3);
  const dir = new Float32Array(W * H * 4);
  const one = new Float32Array(W * H);
  const kept = new Map<string, Kept>();
  let turn = 0;
  /** Squares of the textures that need writing again, oldest first. */
  const dirty = new Set<number>();
  const spoil = (s: Share) => {
    for (let y = s.j0 >> TILE; y <= s.j1 >> TILE; y++) for (let x = s.i0 >> TILE; x <= s.i1 >> TILE; x++) dirty.add(y * ACROSS + x);
  };

  const texture = () => {
    const t = new THREE.DataTexture(new Uint16Array(W * H * 4), W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    return t;
  };
  const light = texture();
  const from = texture();

  /**
   * Whether the straight line between two texel positions crosses no wall. Walls
   * are whole cells, so it steps from cell to cell rather than texel to texel.
   */
  const sees = (x0: number, y0: number, x1: number, y1: number) => {
    const ax = x0 / PER_UNIT, ay = y0 / PER_UNIT, bx = x1 / PER_UNIT, by = y1 / PER_UNIT;
    let x = ax | 0;
    let y = ay | 0;
    const dx = bx - ax;
    const dy = by - ay;
    const stepX = Math.abs(1 / dx);
    const stepY = Math.abs(1 / dy);
    let nextX = (dx > 0 ? x + 1 - ax : ax - x) * stepX;
    let nextY = (dy > 0 ? y + 1 - ay : ay - y) * stepY;
    for (let n = Math.abs((bx | 0) - x) + Math.abs((by | 0) - y); n > 0; n--) {
      if (nextX < nextY) {
        nextX += stepX;
        x += dx > 0 ? 1 : -1;
      } else {
        nextY += stepY;
        y += dy > 0 ? 1 : -1;
      }
      if (walls[y * MAP_X + x]) return false;
    }
    return true;
  };

  const share = (s: Source, key: string): Share => {
    const sx = (s.x + MAP_X / 2) * PER_UNIT;
    const sy = (s.z + MAP_Z / 2) * PER_UNIT;
    const reach = s.radius * PER_UNIT;
    const i0 = Math.max(1, Math.floor(sx - reach));
    const i1 = Math.min(W - 2, Math.ceil(sx + reach));
    const j0 = Math.max(1, Math.floor(sy - reach));
    const j1 = Math.min(H - 2, Math.ceil(sy + reach));
    for (let j = j0 - 1; j <= j1 + 1; j++) one.fill(0, j * W + i0 - 1, j * W + i1 + 2);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * W + i;
        const d = Math.hypot(i + 0.5 - sx, j + 0.5 - sy) / PER_UNIT;
        if (d >= s.radius || solid[k]) continue;
        // Two sight points soften the edge of a shadow.
        const seen = (Number(sees(sx, sy, i + 0.2, j + 0.3)) + Number(sees(sx, sy, i + 0.8, j + 0.7))) / 2;
        const window = (1 - (d / s.radius) ** 2) ** 2;
        one[k] = (seen * window) / (0.55 + d * d * 0.42);
      }
    const wide = i1 - i0 + 1;
    const values = new Float32Array(wide * (j1 - j0 + 1));
    // Light creeps a little way onto the stones that edge the lit floor.
    const edge: number[] = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (solid[j * W + i]) edge.push(j * W + i);
    const next = new Float32Array(edge.length);
    for (let pass = 0; pass < 3; pass++) {
      for (let n = 0; n < edge.length; n++) {
        const k = edge[n]!;
        next[n] = Math.max(one[k]!, 0.82 * Math.max(one[k - 1]!, one[k + 1]!, one[k - W]!, one[k + W]!));
      }
      for (let n = 0; n < edge.length; n++) one[edge[n]!] = next[n]!;
    }
    for (let j = j0; j <= j1; j++) values.set(one.subarray(j * W + i0, j * W + i1 + 1), (j - j0) * wide);
    return { key, x: sx, y: sy, i0, i1, j0, j1, values, stale: false };
  };

  const writeTile = (tile: number, sources: readonly Source[]) => {
    const x0 = (tile % ACROSS) << TILE;
    const y0 = Math.floor(tile / ACROSS) << TILE;
    const x1 = Math.min(W, x0 + (1 << TILE)) - 1;
    const y1 = Math.min(H, y0 + (1 << TILE)) - 1;
    for (let j = y0; j <= y1; j++) {
      rgb.fill(0, (j * W + x0) * 3, (j * W + x1 + 1) * 3);
      dir.fill(0, (j * W + x0) * 4, (j * W + x1 + 1) * 4);
    }
    for (const source of sources) {
      const lit = kept.get(source.id);
      if (!lit) continue;
      const { share: s, power, height } = lit;
      if (s.i0 > x1 || s.i1 < x0 || s.j0 > y1 || s.j1 < y0) continue;
      const [r, g, b] = lit.colour;
      const wide = s.i1 - s.i0 + 1;
      for (let j = Math.max(y0, s.j0); j <= Math.min(y1, s.j1); j++)
        for (let i = Math.max(x0, s.i0); i <= Math.min(x1, s.i1); i++) {
          const v = s.values[(j - s.j0) * wide + i - s.i0]! * power;
          if (v <= 0) continue;
          const k = j * W + i;
          rgb[k * 3] += r * v;
          rgb[k * 3 + 1] += g * v;
          rgb[k * 3 + 2] += b * v;
          dir[k * 4] += ((s.x - i - 0.5) / PER_UNIT) * v;
          dir[k * 4 + 1] += ((s.y - j - 0.5) / PER_UNIT) * v;
          dir[k * 4 + 2] += height * v;
          dir[k * 4 + 3] += v;
        }
    }
    const a = light.image.data as Uint16Array;
    const b = from.image.data as Uint16Array;
    const half = THREE.DataUtils.toHalfFloat;
    for (let j = y0; j <= y1; j++)
      for (let i = x0; i <= x1; i++) {
        const k = j * W + i;
        const w = dir[k * 4 + 3]!;
        for (let n = 0; n < 3; n++) {
          a[k * 4 + n] = w ? half(rgb[k * 3 + n]!) : 0;
          b[k * 4 + n] = w ? half(dir[k * 4 + n]! / w) : 0;
        }
      }
  };
  const write = (sources: readonly Source[], tiles: number) => {
    let n = 0;
    for (const tile of dirty) {
      if (n >= tiles) break;
      dirty.delete(tile);
      writeTile(tile, sources);
      n++;
    }
    if (n) light.needsUpdate = from.needsUpdate = true;
  };

  return {
    light,
    from,
    setKnown(known) {
      let x0 = COLS, x1 = -1, y0 = ROWS, y1 = -1;
      for (let i = 0; i < cells.length; i++) {
        const now = known[i] === WALL ? 1 : 0;
        if (cells[i] === now) continue;
        cells[i] = now;
        const c = i % COLS;
        const r = Math.floor(i / COLS);
        x0 = Math.min(x0, c);
        x1 = Math.max(x1, c);
        y0 = Math.min(y0, r);
        y1 = Math.max(y1, r);
      }
      if (x1 < 0) return;
      for (let i = 0; i < cells.length; i++) walls[(Math.floor(i / COLS) + (MAP_Z - ROWS) / 2) * MAP_X + (i % COLS) + (MAP_X - COLS) / 2] = cells[i]!;
      for (let j = 0; j < H; j++)
        for (let i = 0; i < W; i++) {
          const c = Math.floor((i + 0.5) / PER_UNIT - MAP_X / 2 + COLS / 2);
          const r = Math.floor((j + 0.5) / PER_UNIT - MAP_Z / 2 + ROWS / 2);
          solid[j * W + i] = c >= 0 && r >= 0 && c < COLS && r < ROWS ? cells[r * COLS + c]! : 0;
        }
      const texel = (cell: number, size: number, map: number) => (cell - size / 2 + map / 2) * PER_UNIT;
      const [a, b, c, d] = [texel(x0, COLS, MAP_X), texel(x1 + 1, COLS, MAP_X), texel(y0, ROWS, MAP_Z), texel(y1 + 1, ROWS, MAP_Z)];
      for (const { share: s } of kept.values()) if (s.i1 >= a && s.i0 <= b && s.j1 >= c && s.j0 <= d) s.stale = true;
    },
    bake(sources, budget = Infinity, tiles = Infinity) {
      let done = true;
      const wanted = new Set(sources.map((s) => s.id));
      for (const [id, k] of kept)
        if (!wanted.has(id)) {
          spoil(k.share);
          kept.delete(id);
        }
      // New lights and then the longest waiting go first.
      const waiting = (s: Source) => kept.get(s.id)?.made ?? -1;
      const order = [...sources].sort((a, b) => waiting(a) - waiting(b));
      for (const s of order) {
        const key = `${Math.round(s.x * PER_UNIT)},${Math.round(s.z * PER_UNIT)},${s.radius}`;
        let k = kept.get(s.id);
        if (!k || k.share.stale || k.share.key !== key) {
          if (budget > 0) {
            budget--;
            if (k) spoil(k.share);
            const fresh = share(s, key);
            if (k) k.share = fresh;
            else kept.set(s.id, (k = { share: fresh, made: 0, shown: '', height: s.height, colour: [0, 0, 0], power: 0 }));
            k.shown = '';
            k.made = ++turn;
          } else done = false;
        }
        if (!k) continue;
        const shown = `${s.power},${s.height},${s.colour.r},${s.colour.g},${s.colour.b}`;
        if (shown === k.shown) continue;
        k.shown = shown;
        k.power = s.power;
        k.height = s.height;
        k.colour = [s.colour.r, s.colour.g, s.colour.b];
        spoil(k.share);
      }
      write(sources, tiles);
      return done && dirty.size === 0;
    },
    stands(id) {
      const share = kept.get(id)?.share;
      return share && { x: share.x / PER_UNIT - MAP_X / 2, z: share.y / PER_UNIT - MAP_Z / 2 };
    },
    dispose() {
      kept.clear();
      light.dispose();
      from.dispose();
    },
  };
}
