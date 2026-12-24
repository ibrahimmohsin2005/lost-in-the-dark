import * as THREE from 'three';
import { COLS, ROWS, type Maze } from '../engine/grid';
import { createCellTexture, createWallMaterial, GLOW_LAYER, REFLECTION_LAYER, uniforms, WALL_HEIGHT } from './materials';

export interface Cell {
  c: number;
  r: number;
}

export type SetMode = 'drop' | 'smash' | 'instant';

export interface Walls {
  object: THREE.Group;
  rise(): Promise<void>;
  setCell(c: number, r: number, wall: boolean, mode: SetMode): void;
  /** Advances the animations; dt is in seconds. */
  update(dt: number): void;
  /** Holds the rise at a moment, for screenshots. */
  seek(ms: number): void;
  /** Blocks drawn when nothing is moving. */
  count(): number;
  /** Frees the GPU resources; the walls cannot be used afterwards. */
  dispose(): void;
}

const CHALK_MS = 1000;
const GROW_AFTER = 700; // the first walls start while the last chalk is still drawing
const DELAY_PER_CELL = 45;
const GROW_MS = 600;
const FARTHEST = Math.hypot(COLS / 2, ROWS / 2);
const LIGHTS_AT = GROW_AFTER + FARTHEST * DELAY_PER_CELL + GROW_MS + 450;
const LIGHTS_MS = 1300;
export const RISE_MS = Math.ceil(LIGHTS_AT + LIGHTS_MS);
const DROP_MS = 520;
const SMASH_MS = 320;
const DROP_HEIGHT = 7;
const FALL = 0.65; // share of the drop spent in the air; the rest is the bounce

/** North, east, south, west. */
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
/** North-east, south-east, south-west, north-west. */
const DIAGONALS = [[1, -1], [1, 1], [-1, 1], [-1, -1]] as const;

/** What is left once the lights are out: known ground stays readable at 12%. */
const DARK_ROOM = 0.12;
const DARK_EDGE = 0.12;

const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

/**
 * The walls within 2 cells of a free cell, and any rock sealed inside them, so a
 * thick island is not hollow. Rock further out is never seen.
 */
export function wallCells({ cells }: Pick<Maze, 'cells'>): Cell[] {
  const near = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < near.length; i++) {
    if (!cells[i]) continue;
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    for (let y = r - 2; y <= r + 2; y++)
      for (let x = c - 2; x <= c + 2; x++) if (inside(x, y)) near[y * COLS + x] = 1;
  }
  // Flood the far rock in from the border; whatever it cannot reach is sealed in.
  const outer = new Uint8Array(COLS * ROWS);
  const queue: number[] = [];
  const flood = (c: number, r: number) => {
    const i = r * COLS + c;
    if (!inside(c, r) || near[i] || outer[i]) return;
    outer[i] = 1;
    queue.push(i);
  };
  for (let c = 0; c < COLS; c++) [0, ROWS - 1].forEach((r) => flood(c, r));
  for (let r = 0; r < ROWS; r++) [0, COLS - 1].forEach((c) => flood(c, r));
  for (let i = queue.pop(); i !== undefined; i = queue.pop())
    for (const [dc, dr] of SIDES) flood((i % COLS) + dc, Math.floor(i / COLS) + dr);

  const out: Cell[] = [];
  for (let i = 0; i < outer.length; i++)
    if (!cells[i] && !outer[i]) out.push({ c: i % COLS, r: Math.floor(i / COLS) });
  return out;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => clamp(v) * clamp(v) * (3 - 2 * clamp(v));
const overshoot = (v: number) => 1 + 2.4 * (v - 1) ** 3 + 1.4 * (v - 1) ** 2;
/** A repeatable 0..1 value per cell. */
const hash = (i: number) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export function createWalls(maze: Maze): Walls {
  const cells = maze.cells.slice();
  const total = COLS * ROWS;
  const data = new Uint8Array(total * 4);
  const texture = createCellTexture(data);
  uniforms.uCells.value = texture;

  const geometry = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const attribute = (name: string, size: number) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(total * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  const open = attribute('aOpen', 4);
  const corner = attribute('aCorner', 4);
  const tone = attribute('aTone', 1);

  const mesh = new THREE.InstancedMesh(geometry, createWallMaterial(), total);
  const mirror = new THREE.InstancedMesh(geometry, createWallMaterial(true), total);
  mirror.instanceMatrix = mesh.instanceMatrix;
  mirror.scale.y = -1;
  mirror.layers.set(REFLECTION_LAYER); // the stage's camera decides whether it shows
  // Depth only, on the glow layer: walls hide the glow of what stands behind them.
  const blind = createWallMaterial();
  blind.colorWrite = false;
  const occluder = new THREE.InstancedMesh(geometry, blind, total);
  occluder.instanceMatrix = mesh.instanceMatrix;
  occluder.layers.set(GLOW_LAYER);
  mesh.frustumCulled = mirror.frustumCulled = occluder.frustumCulled = false;
  const object = new THREE.Group();
  object.add(mesh, mirror, occluder);

  /** `from` is how high a block was when it began to break. */
  const moving = new Map<number, { mode: 'drop' | 'smash'; t: number; from: number }>();
  let time = RISE_MS;
  let playing = false;
  let finish: (() => void) | undefined;
  const matrix = new THREE.Matrix4();

  /** How far through the rise a cell stands: 0 flat, 1 full, a little over in between. */
  const grown = (i: number) => {
    const distance = Math.hypot((i % COLS) - (COLS - 1) / 2, Math.floor(i / COLS) - (ROWS - 1) / 2);
    const v = clamp((time - GROW_AFTER - distance * DELAY_PER_CELL) / GROW_MS);
    return v <= 0 ? 0 : overshoot(v);
  };

  const airborne = (i: number) => {
    const anim = moving.get(i);
    return anim?.mode === 'drop' && anim.t < FALL * DROP_MS;
  };
  const dropLift = (t: number) => DROP_HEIGHT * (1 - clamp(t / DROP_MS / FALL) ** 2);

  /** Which blocks stand; recomputed only after an edit or a landing. */
  let layout: { falling: string; seen: Uint8Array; drawn: Set<number> } | undefined;
  const standing = () => {
    const aloft = [...moving.keys()].filter(airborne);
    const falling = aloft.join();
    if (layout?.falling !== falling) {
      // The floor and the neighbours treat a falling block's cell as still free.
      const seen = cells.slice();
      for (const i of aloft) seen[i] = 1;
      layout = { falling, seen, drawn: new Set(wallCells({ cells: seen }).map(({ c, r }) => r * COLS + c)) };
    }
    return layout;
  };

  const write = () => {
    const { seen, drawn } = standing();
    const isDrawn = (c: number, r: number) => inside(c, r) && drawn.has(r * COLS + c);
    const isFree = (c: number, r: number) => inside(c, r) && seen[r * COLS + c] === 1;
    let n = 0;
    data.fill(0);
    for (let i = 0; i < total; i++) {
      const c = i % COLS;
      const r = Math.floor(i / COLS);
      const anim = moving.get(i);
      const falling = airborne(i);
      data[i * 4 + 1] = drawn.has(i) ? 255 : 0;
      data[i * 4 + 2] = seen[i] ? 255 : 0;
      if (!drawn.has(i) && !falling && anim?.mode !== 'smash') continue;

      let height = WALL_HEIGHT * (1 + (hash(i) - 0.5) * 0.045) * grown(i);
      let lift = 0;
      let width = 1;
      let shade = height / WALL_HEIGHT;
      if (anim?.mode === 'drop') {
        const v = anim.t / DROP_MS;
        lift = dropLift(anim.t);
        const bounce = v > FALL ? Math.sin(((v - FALL) / (1 - FALL)) * Math.PI) : 0;
        height *= 1 - 0.14 * bounce;
        if (falling) shade = 0;
      } else if (anim?.mode === 'smash') {
        const v = anim.t / SMASH_MS;
        lift = anim.from * (1 - smooth(v));
        height *= 1 - smooth(v);
        width = 1 - 0.35 * v;
        shade = anim.from > 0 ? 0 : height / WALL_HEIGHT;
      }
      data[i * 4] = 255 * clamp(shade);
      if (height < 0.004) continue;

      matrix.makeScale(width, height, width).setPosition(c - (COLS - 1) / 2, lift, r - (ROWS - 1) / 2);
      mesh.setMatrixAt(n, matrix);
      SIDES.forEach(([dc, dr], k) => {
        const x = c + dc;
        const y = r + dr;
        // A block in the air is lit all round, except against others falling with it.
        open.array[n * 4 + k] = falling
          ? Number(!(inside(x, y) && airborne(y * COLS + x)))
          : isFree(x, y) ? 1 : isDrawn(x, y) ? 0 : 0.3;
      });
      DIAGONALS.forEach(([dc, dr], k) => {
        const inner = !falling && isFree(c + dc, r + dr) && !isFree(c + dc, r) && !isFree(c, r + dr);
        corner.array[n * 4 + k] = inner ? 1 : 0;
      });
      tone.array[n] = hash(i + 4096) - 0.5;
      n++;
    }
    mesh.count = mirror.count = occluder.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    open.needsUpdate = corner.needsUpdate = tone.needsUpdate = true;
    texture.needsUpdate = true;
  };

  const light = () => {
    const out = smooth((time - LIGHTS_AT) / LIGHTS_MS);
    uniforms.uRoom.value = 1 + (DARK_ROOM - 1) * out;
    uniforms.uEdge.value = 1 + (DARK_EDGE - 1) * out;
    uniforms.uChalkRadius.value = (time / CHALK_MS) * (FARTHEST + 2);
    // Chalk lights up first, then dims as the stone takes over.
    uniforms.uChalk.value = time >= RISE_MS ? 0 : 1 - smooth((time - 1500) / 1300);
  };

  /** Resolves a waiting rise(), whether it ran its course or was cut short. */
  const settle = () => {
    finish?.();
    finish = undefined;
  };

  const show = (ms: number) => {
    time = Math.min(ms, RISE_MS);
    light();
    write();
    if (time >= RISE_MS) {
      playing = false;
      settle();
    }
  };

  show(0);

  return {
    object,
    rise() {
      settle();
      playing = true;
      return new Promise<void>((resolve) => {
        finish = resolve;
        show(0);
      });
    },
    setCell(c, r, wall, mode) {
      if (!inside(c, r) || Boolean(cells[r * COLS + c]) !== wall) return;
      const i = r * COLS + c;
      cells[i] = wall ? 0 : 1;
      layout = undefined;
      const before = moving.get(i);
      moving.delete(i);
      if (mode !== 'instant' && mode === (wall ? 'drop' : 'smash')) {
        const from = before?.mode === 'drop' && mode === 'smash' ? dropLift(before.t) : 0;
        moving.set(i, { mode, t: 0, from });
      }
      write();
    },
    update(dt) {
      if (!playing && moving.size === 0) return;
      for (const [i, anim] of moving) {
        anim.t += dt * 1000;
        if (anim.t >= (anim.mode === 'drop' ? DROP_MS : SMASH_MS)) moving.delete(i);
      }
      if (playing) show(time + dt * 1000);
      else write();
    },
    seek(ms) {
      playing = false;
      show(ms);
      settle();
    },
    count: () => mesh.count,
    dispose() {
      playing = false;
      moving.clear();
      settle();
      object.removeFromParent();
      // Each mesh frees its instance buffers, then the things they share go.
      for (const m of [mesh, mirror, occluder]) {
        m.dispose();
        (m.material as THREE.Material).dispose();
      }
      geometry.dispose();
      texture.dispose();
      if (uniforms.uCells.value === texture) uniforms.uCells.value = null;
    },
  };
}
