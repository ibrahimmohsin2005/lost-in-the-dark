/**
 * Torch and flame light, baked on the CPU into two textures: how much light
 * reaches each spot, and where it mostly comes from. Walls block it. The shaders
 * then light stone with its normal maps without one GPU light per flame.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';

export const PER_UNIT = 8;
export const MAP_X = COLS + 6;
export const MAP_Z = ROWS + 6;
const W = MAP_X * PER_UNIT;
const H = MAP_Z * PER_UNIT;

export interface Source {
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
  bake(sources: readonly Source[]): void;
}

export function createLightMap(open: (x: number, z: number) => boolean): LightMap {
  const rgb = new Float32Array(W * H * 3);
  const dir = new Float32Array(W * H * 4);
  const solid = new Uint8Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) solid[j * W + i] = open((i + 0.5) / PER_UNIT - MAP_X / 2, (j + 0.5) / PER_UNIT - MAP_Z / 2) ? 0 : 1;

  const texture = () => {
    const t = new THREE.DataTexture(new Uint16Array(W * H * 4), W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    return t;
  };
  const light = texture();
  const from = texture();

  /** Whether the straight line between two texel positions crosses no wall. */
  const sees = (x0: number, y0: number, x1: number, y1: number) => {
    const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / 0.9);
    for (let k = 1; k <= steps; k++) {
      const x = Math.floor(x0 + ((x1 - x0) * k) / steps);
      const y = Math.floor(y0 + ((y1 - y0) * k) / steps);
      if (solid[y * W + x]) return false;
    }
    return true;
  };

  return {
    light,
    from,
    bake(sources) {
      rgb.fill(0);
      dir.fill(0);
      const one = new Float32Array(W * H);
      for (const s of sources) {
        const sx = (s.x + MAP_X / 2) * PER_UNIT;
        const sy = (s.z + MAP_Z / 2) * PER_UNIT;
        const reach = s.radius * PER_UNIT;
        const i0 = Math.max(1, Math.floor(sx - reach));
        const i1 = Math.min(W - 2, Math.ceil(sx + reach));
        const j0 = Math.max(1, Math.floor(sy - reach));
        const j1 = Math.min(H - 2, Math.ceil(sy + reach));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const k = j * W + i;
            one[k] = 0;
            const d = Math.hypot(i + 0.5 - sx, j + 0.5 - sy) / PER_UNIT;
            if (d >= s.radius || solid[k]) continue;
            // Two sight points soften the edge of a shadow.
            const seen = (Number(sees(sx, sy, i + 0.2, j + 0.3)) + Number(sees(sx, sy, i + 0.8, j + 0.7))) / 2;
            const window = (1 - (d / s.radius) ** 2) ** 2;
            one[k] = (seen * window * s.power) / (0.55 + d * d * 0.42);
          }
        // Light creeps a little way onto the stones that edge the lit floor.
        for (let pass = 0; pass < 3; pass++) {
          const before = one.slice();
          for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
              const k = j * W + i;
              if (!solid[k]) continue;
              one[k] = Math.max(one[k]!, 0.82 * Math.max(before[k - 1]!, before[k + 1]!, before[k - W]!, before[k + W]!));
            }
        }
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const k = j * W + i;
            const v = one[k]!;
            one[k] = 0;
            if (v <= 0) continue;
            rgb[k * 3] += s.colour.r * v;
            rgb[k * 3 + 1] += s.colour.g * v;
            rgb[k * 3 + 2] += s.colour.b * v;
            dir[k * 4] += ((sx - i - 0.5) / PER_UNIT) * v;
            dir[k * 4 + 1] += ((sy - j - 0.5) / PER_UNIT) * v;
            dir[k * 4 + 2] += s.height * v;
            dir[k * 4 + 3] += v;
          }
      }
      const a = light.image.data as Uint16Array;
      const b = from.image.data as Uint16Array;
      const half = THREE.DataUtils.toHalfFloat;
      for (let k = 0; k < W * H; k++) {
        const w = dir[k * 4 + 3]! || 1;
        for (let n = 0; n < 3; n++) {
          a[k * 4 + n] = half(rgb[k * 3 + n]!);
          b[k * 4 + n] = half(dir[k * 4 + n]! / w);
        }
      }
      light.needsUpdate = from.needsUpdate = true;
    },
  };
}
