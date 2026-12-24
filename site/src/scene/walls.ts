import * as THREE from 'three';
import { COLS, ROWS, type Maze } from '../engine/grid';
import { createCellTexture, createWallMaterial, uniforms, WALL_HEIGHT } from './materials';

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

/** What is left once the lights are out, until robots bring their own. */
const DARK_ROOM = 0.22;
const DARK_EDGE = 0.2;

const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

/** The walls within 2 cells of a free cell. Rock further in is never seen. */
export function wallCells({ cells }: Pick<Maze, 'cells'>): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (cells[r * COLS + c]) continue;
      near: for (let y = r - 2; y <= r + 2; y++)
        for (let x = c - 2; x <= c + 2; x++)
          if (inside(x, y) && cells[y * COLS + x]) {
            out.push({ c, r });
            break near;
          }
    }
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
  mirror.name = 'reflection';
  mesh.frustumCulled = mirror.frustumCulled = false;
  const object = new THREE.Group();
  object.add(mesh, mirror);

  let drawn = new Set<number>();
  const moving = new Map<number, { mode: 'drop' | 'smash'; t: number }>();
  let time = RISE_MS;
  let playing = false;
  let finish: (() => void) | undefined;
  const matrix = new THREE.Matrix4();

  const relist = () => {
    drawn = new Set(wallCells({ cells }).map(({ c, r }) => r * COLS + c));
  };

  /** How far through the rise a cell stands: 0 flat, 1 full, a little over in between. */
  const grown = (i: number) => {
    const distance = Math.hypot((i % COLS) - (COLS - 1) / 2, Math.floor(i / COLS) - (ROWS - 1) / 2);
    const v = clamp((time - GROW_AFTER - distance * DELAY_PER_CELL) / GROW_MS);
    return v <= 0 ? 0 : overshoot(v);
  };

  const write = () => {
    const isDrawn = (c: number, r: number) => inside(c, r) && drawn.has(r * COLS + c);
    const isFree = (c: number, r: number) => inside(c, r) && cells[r * COLS + c] === 1;
    let n = 0;
    data.fill(0);
    for (let i = 0; i < total; i++) {
      const c = i % COLS;
      const r = Math.floor(i / COLS);
      const anim = moving.get(i);
      data[i * 4 + 1] = drawn.has(i) ? 255 : 0;
      data[i * 4 + 2] = cells[i] ? 255 : 0;
      if (!drawn.has(i) && anim?.mode !== 'smash') continue;

      let height = WALL_HEIGHT * (1 + (hash(i) - 0.5) * 0.045) * grown(i);
      let lift = 0;
      let width = 1;
      let shade = height / WALL_HEIGHT;
      if (anim?.mode === 'drop') {
        const v = anim.t / DROP_MS;
        const fall = clamp(v / 0.65);
        lift = 7 * (1 - fall * fall);
        const bounce = v > 0.65 ? Math.sin(((v - 0.65) / 0.35) * Math.PI) : 0;
        height *= 1 - 0.14 * bounce;
        shade *= fall ** 4;
      } else if (anim?.mode === 'smash') {
        const v = anim.t / SMASH_MS;
        height *= 1 - smooth(v);
        width = 1 - 0.35 * v;
        shade = height / WALL_HEIGHT;
      }
      data[i * 4] = 255 * clamp(shade);
      if (height < 0.004) continue;

      matrix.makeScale(width, height, width).setPosition(c - (COLS - 1) / 2, lift, r - (ROWS - 1) / 2);
      mesh.setMatrixAt(n, matrix);
      const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
      sides.forEach(([dc, dr], k) => {
        open.array[n * 4 + k] = isFree(c + dc, r + dr) ? 1 : isDrawn(c + dc, r + dr) ? 0 : 0.3;
      });
      const diagonals = [[1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
      diagonals.forEach(([dc, dr], k) => {
        const inner = isFree(c + dc, r + dr) && !isFree(c + dc, r) && !isFree(c, r + dr);
        corner.array[n * 4 + k] = inner ? 1 : 0;
      });
      tone.array[n] = hash(i + 4096) - 0.5;
      n++;
    }
    mesh.count = mirror.count = n;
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

  const show = (ms: number) => {
    time = Math.min(ms, RISE_MS);
    light();
    write();
    if (time >= RISE_MS) {
      playing = false;
      finish?.();
      finish = undefined;
    }
  };

  relist();
  show(0);

  return {
    object,
    rise() {
      finish?.();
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
      relist();
      if (mode === 'instant') moving.delete(i);
      else if (mode === (wall ? 'drop' : 'smash')) moving.set(i, { mode, t: 0 });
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
    },
    count: () => mesh.count,
  };
}
