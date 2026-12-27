/**
 * What has been discovered, per explorer, and the darkness over everything else:
 * the soft edge of the known, the distances that shade the rock cover, and the
 * low mist. All of it eases, so nothing pops into view.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import { createMist } from '../dungeon/flames';
import { blankAccount, blankKnown, FLOOR, hear, inside, joinKnown, UNKNOWN, WALL, type Known } from '../dungeon/known';
import { rockPlan } from '../dungeon/rock';
import { uniforms } from '../dungeon/shade';
import { LIT_H, LIT_W } from './lights';

export type Slot = 0 | 1 | 2 | 3;

export interface Fog {
  /** Mist lying over what nobody has seen. */
  object: THREE.Group;
  /**
   * What one explorer knows, and the cells it is looking at now; the scene reads
   * nothing else about the maze.
   */
  setKnown(robot: Slot, known: Uint8Array, lit?: Uint8Array): void;
  /** A cell seen to change by hand. Ignored where nothing is known yet. */
  observe(c: number, r: number, wall: boolean): void;
  /**
   * Whose knowledge is shown. Without `byHand`, only what they themselves report:
   * a change by hand they have not seen is left out.
   */
  setView(mask: [number, number, number, number], byHand?: boolean): void;
  /**
   * Shows the whole maze as it stands (1 for floor), whatever anyone knows, or
   * with null only what has been discovered again. Give it anew after a change.
   */
  bare(truth: Uint8Array | null): void;
  /** Lifts the mist, for the end of a race. */
  burnAway(): void;
  /** What the chosen explorers know between them. */
  readonly known: Known;
  /** Goes up every time `known` changes. */
  readonly version: number;
  readonly soft: THREE.DataTexture;
  /** Starts easing the darkness to match `known`, once the stone for it is in place. */
  reveal(known?: Known): void;
  /** Jumps to the end of any easing. */
  settle(): void;
  /** Advances the easing and the drift; dt is in seconds. */
  update(dt: number): void;
  /** How many of the three mist layers are drawn. */
  setLayers(count: number): void;
  dispose(): void;
}

const EASE = 8; // per second: most of the way in 0.3 s
const BURN_S = 2.5;
const PER = LIT_W / COLS;

/** The known cells as a mask on 4 px texels, blurred to a soft shore. */
function shore(known: Known, out: Float32Array) {
  const flat = new Float32Array(LIT_W * LIT_H);
  for (let i = 0; i < known.length; i++) {
    if (known[i] === UNKNOWN) continue;
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    for (let y = 0; y < PER; y++) flat.fill(1, (r * PER + y) * LIT_W + c * PER, (r * PER + y) * LIT_W + (c + 1) * PER);
  }
  const across = new Float32Array(LIT_W * LIT_H);
  out.set(flat);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < LIT_H; j++) {
      const row = j * LIT_W;
      for (let i = 0; i < LIT_W; i++) across[row + i] = out[row + Math.max(0, i - 1)]! + out[row + i]! + out[row + Math.min(LIT_W - 1, i + 1)]!;
    }
    for (let j = 0; j < LIT_H; j++) {
      const up = Math.max(0, j - 1) * LIT_W;
      const down = Math.min(LIT_H - 1, j + 1) * LIT_W;
      for (let i = 0; i < LIT_W; i++) out[j * LIT_W + i] = (across[up + i]! + across[j * LIT_W + i]! + across[down + i]!) / 9;
    }
  }
}

/** A value on its way to a goal. */
function eased(size: number, start: number, write: (value: Float32Array) => void) {
  const value = new Float32Array(size).fill(start);
  const goal = value.slice();
  let moving = false;
  write(value);
  return {
    goal,
    go: () => void (moving = true),
    step(share: number) {
      if (!moving) return;
      moving = false;
      for (let i = 0; i < size; i++) {
        const d = goal[i]! - value[i]!;
        if (d === 0) continue;
        if (share >= 1 || Math.abs(d) < 0.01) value[i] = goal[i]!;
        else {
          value[i]! += d * share;
          moving = true;
        }
      }
      write(value);
    },
  };
}

export function createFog(): Fog {
  const all = [blankAccount(), blankAccount(), blankAccount(), blankAccount()];
  const hand = blankAccount();
  let now = 0;
  const mask = [1, 1, 1, 1];
  let handed = true;
  const none = blankAccount();
  const known = blankKnown();
  let version = 0;

  const softTexture = new THREE.DataTexture(new Uint8Array(LIT_W * LIT_H), LIT_W, LIT_H, THREE.RedFormat);
  softTexture.magFilter = softTexture.minFilter = THREE.LinearFilter;
  const soft = eased(LIT_W * LIT_H, 0, (v) => {
    const bytes = softTexture.image.data as Uint8Array;
    for (let i = 0; i < v.length; i++) bytes[i] = v[i]! * 255;
    softTexture.needsUpdate = true;
  });

  const fieldTexture = new THREE.DataTexture(new Uint16Array(COLS * ROWS * 2), COLS, ROWS, THREE.RGFormat, THREE.HalfFloatType);
  fieldTexture.magFilter = fieldTexture.minFilter = THREE.LinearFilter;
  const nothing = rockPlan(blankKnown()).field;
  const field = eased(COLS * ROWS * 2, 0, (v) => {
    const half = fieldTexture.image.data as Uint16Array;
    for (let i = 0; i < v.length; i++) half[i] = THREE.DataUtils.toHalfFloat(v[i]!);
    fieldTexture.needsUpdate = true;
  });
  field.goal.set(nothing);
  field.go();
  field.step(1);

  uniforms.uSoft.value = softTexture;
  uniforms.uField.value = fieldTexture;

  const object = createMist();
  const layers = object.children as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[];
  const alphas = layers.map((m) => m.material.uniforms.uAlpha!.value as number);
  let burn: number | undefined;
  let truth: Known | null = null;
  /** How far the mist is lifted while the whole maze is shown. */
  let lift = 0;

  const join = () => {
    const next = truth ?? joinKnown(all, mask, handed ? hand : none);
    if (next.every((v, i) => v === known[i])) return;
    known.set(next);
    version++;
  };

  return {
    object,
    known,
    soft: softTexture,
    get version() {
      return version;
    },
    setKnown(robot, next, lit) {
      hear(all[robot]!, next, ++now, lit);
      join();
    },
    observe(c, r, wall) {
      const i = r * COLS + c;
      // Known to anyone, shown just now or not.
      if (!inside(c, r) || all.every((a) => a.known[i] === UNKNOWN)) return;
      hand.known[i] = wall ? WALL : FLOOR;
      hand.seen[i] = ++now;
      join();
    },
    setView(next, byHand = true) {
      mask.splice(0, 4, ...next);
      handed = byHand;
      join();
    },
    bare(cells) {
      truth = cells && Uint8Array.from(cells, (v) => (v ? FLOOR : WALL));
      join();
    },
    burnAway() {
      burn ??= 0;
    },
    reveal(shown = known) {
      shore(shown, soft.goal);
      field.goal.set(rockPlan(shown).field);
      soft.go();
      field.go();
    },
    settle() {
      soft.step(1);
      field.step(1);
    },
    update(dt) {
      const share = 1 - Math.exp(-EASE * dt);
      soft.step(share);
      field.step(share);
      const goal = truth ? 1 : 0;
      if ((burn === undefined || burn === 1) && lift === goal) return;
      if (burn !== undefined) burn = Math.min(1, burn + dt / BURN_S);
      lift = Math.abs(goal - lift) < 0.01 ? goal : lift + (goal - lift) * share;
      layers.forEach((m, i) => (m.material.uniforms.uAlpha!.value = alphas[i]! * (1 - (burn ?? 0)) * (1 - lift)));
    },
    setLayers(count) {
      layers.forEach((m, i) => (m.visible = i < count));
    },
    dispose() {
      object.removeFromParent();
      for (const m of layers) {
        m.geometry.dispose();
        m.material.dispose();
      }
      softTexture.dispose();
      fieldTexture.dispose();
    },
  };
}
